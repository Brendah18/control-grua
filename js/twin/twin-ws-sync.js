/**
 * @file twin-ws-sync.js
 * Sincronizador estricto de eventos WebSocket (WSS) para el Gemelo Digital 5.4.
 *
 * REGLAS DE SEGURIDAD E INTEGRIDAD (Prompt Maestro):
 * - Filtra estrictamente por `id_vehiculo` (vehículo #1) y tipos de evento reconocidos.
 * - Correlaciona `id_comando`, `codigo`, `origen` y secuencia/timestamp si existen.
 * - Ignora eventos duplicados (ventana anti-rebote) y eventos obsoletos fuera de orden.
 * - Distingue explícitamente 3 capas:
 *     1) Aceptación HTTP REST (no implica ejecución física)
 *     2) Difusión reportada por WSS (confirma red, no posición real de actuadores)
 *     3) Telemetría física (al no existir sensores en ESP8266 -> "Pose estimada (sin sensores)")
 * - Reconexión SIN replay automático de comandos pendientes.
 */

const VALID_TWIN_WS_EVENTS = new Set([
  "CONEXION_ESTABLECIDA",
  "MOVIMIENTO_INDIVIDUAL",
  "ESTADO_ACTUALIZADO",
  "DEMO_INICIADA",
  "DEMO_PASO",
  "DEMO_PAUSA",
  "DEMO_FINALIZADA",
  "VELOCIDAD_ACTUALIZADA",
  "CLAXON",
]);

function normalizeCmd(raw) {
  return String(raw || "")
    .trim()
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, "_");
}

function parseTimestampMs(raw) {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw > 1e12 ? raw : raw * 1000;
  }
  const parsed = Date.parse(String(raw));
  return Number.isFinite(parsed) ? parsed : null;
}

export class TwinWsSync {
  constructor({
    vehicleId = 1,
    dedupWindowMs = 260,
    nowFn = () => Date.now(),
    onValidCommandEvent = () => {},
    onStatusUpdate = () => {},
  } = {}) {
    this.vehicleId = Number(vehicleId) || 1;
    this.dedupWindowMs = dedupWindowMs;
    this._now = nowFn;
    this._onValidCommandEvent = onValidCommandEvent;
    this._onStatusUpdate = onStatusUpdate;

    this.wsConnected = false;
    this.lastSeq = -1;
    this.lastEventTimestampMs = 0;
    this.lastEventFingerprint = "";
    this.lastEventAtMs = 0;
    this.ignoredCount = 0;
    this.acceptedCount = 0;

    // 3 capas de trazabilidad estrictamente separadas
    this.httpAcceptance = {
      status: "Sin envíos",
      detail: "POST /api/control/movimiento (aún sin tráfico)",
      at: null,
    };
    this.wssBroadcast = {
      evento: "En espera",
      comando: "DETENER",
      idComando: 13,
      detail: "Sin eventos recibidos",
      at: null,
    };
    this.telemetry = {
      hasHardwareSensors: false,
      label: "Pose estimada (sin sensores en hardware)",
    };
  }

  getSnapshot() {
    return {
      vehicleId: this.vehicleId,
      wsConnected: this.wsConnected,
      acceptedCount: this.acceptedCount,
      ignoredCount: this.ignoredCount,
      httpAcceptance: { ...this.httpAcceptance },
      wssBroadcast: { ...this.wssBroadcast },
      telemetry: { ...this.telemetry },
    };
  }

  recordHttpAcceptance({ status = 200, codigo = "", latencyMs = 0, accepted = true, detail = "" } = {}) {
    this.httpAcceptance = {
      status: accepted ? `HTTP ${status} · ${codigo}` : `ERROR HTTP ${status}`,
      detail: detail || (accepted
        ? `Aceptado por API (${latencyMs} ms) — NO confirma movimiento físico`
        : "Rechazado o sin respuesta"),
      at: this._now(),
    };
    this._emitStatus();
  }

  setWsConnectionState(connected) {
    const isOnline = Boolean(connected);
    const changed = this.wsConnected !== isOnline;
    this.wsConnected = isOnline;
    if (!isOnline) {
      // Al desconectar, limpiar huella de deduplicación pero NUNCA encolar comandos para replay
      this.lastEventFingerprint = "";
      this.wssBroadcast = {
        ...this.wssBroadcast,
        evento: "DESCONECTADO",
        detail: "WSS caído — reconexión sin replay automático",
        at: this._now(),
      };
    } else if (changed) {
      this.wssBroadcast = {
        ...this.wssBroadcast,
        evento: "CONECTADO",
        detail: "Canal WSS en línea (sin reenvío de cola)",
        at: this._now(),
      };
    }
    this._emitStatus();
  }

  /**
   * Procesa un mensaje crudo recibido por WSS.
   * Retorna `{ accepted: boolean, reason: string, normalized?: object }`.
   */
  ingestWsMessage(payload) {
    if (!payload || typeof payload !== "object") {
      this.ignoredCount += 1;
      return { accepted: false, reason: "Payload inválido" };
    }

    const evento = String(payload.evento || "").trim().toUpperCase();
    if (!VALID_TWIN_WS_EVENTS.has(evento)) {
      this.ignoredCount += 1;
      return { accepted: false, reason: `Evento ignorado (${evento || "vacío"})` };
    }

    // 1. Filtrado estricto por id_vehiculo
    const msgVehicleId = Number(payload.id_vehiculo ?? payload.estado?.id_vehiculo ?? this.vehicleId);
    if (msgVehicleId !== this.vehicleId) {
      this.ignoredCount += 1;
      return { accepted: false, reason: `Vehículo distinto (#${msgVehicleId} != #${this.vehicleId})` };
    }

    // 2. Verificar secuencia explícita si existe (descartar eventos obsoletos)
    if (payload.secuencia !== undefined && payload.secuencia !== null) {
      const seq = Number(payload.secuencia);
      if (Number.isFinite(seq) && seq <= this.lastSeq) {
        this.ignoredCount += 1;
        return { accepted: false, reason: `Evento obsoleto (seq ${seq} <= ${this.lastSeq})` };
      }
      if (Number.isFinite(seq)) this.lastSeq = seq;
    }

    // 3. Verificar timestamp obsoleto si el servidor incluye fecha_actualizacion o timestamp
    const evTs = parseTimestampMs(
      payload.timestamp ?? payload.estado?.fecha_actualizacion ?? payload.fecha_actualizacion
    );
    if (evTs !== null && this.lastEventTimestampMs > 0 && evTs + 50 < this.lastEventTimestampMs) {
      this.ignoredCount += 1;
      return { accepted: false, reason: "Evento con marca de tiempo obsoleta" };
    }
    if (evTs !== null && evTs > this.lastEventTimestampMs) {
      this.lastEventTimestampMs = evTs;
    }

    // 4. Extraer comando real
    const rawCmd =
      payload.comando ||
      payload.codigo ||
      payload.accion ||
      payload.estado?.comando ||
      (evento === "DEMO_PAUSA" || evento === "DEMO_FINALIZADA" ? "DETENER" : "");
    const comando = normalizeCmd(rawCmd);
    const idComando = Number(payload.id_comando ?? payload.estado?.id_comando ?? (comando === "DETENER" ? 13 : 0));
    const origen = String(payload.origen || "WSS").slice(0, 30);
    const duracionMs = Number(payload.duracion_ms || (comando === "SUBIR_BRAZO" || comando === "BAJAR_BRAZO" ? 950 : 850));

    // 5. Deduplicación en ventana corta (excepto ESTADO_ACTUALIZADO keep-alive que extiende movimiento continuo)
    const now = this._now();
    const fingerprint = `${evento}|${idComando}|${comando}|${origen}|${evTs ?? ""}`;
    if (
      evento !== "ESTADO_ACTUALIZADO" &&
      fingerprint === this.lastEventFingerprint &&
      now - this.lastEventAtMs < this.dedupWindowMs
    ) {
      this.ignoredCount += 1;
      return { accepted: false, reason: "Evento WSS duplicado descartado" };
    }
    this.lastEventFingerprint = fingerprint;
    this.lastEventAtMs = now;

    // 6. Verificar si existen sensores reales de telemetría (ESP8266 no envía ángulos/encoders)
    const hasAngles = Boolean(payload.telemetria && typeof payload.telemetria === "object");
    this.telemetry = {
      hasHardwareSensors: hasAngles,
      label: hasAngles
        ? "Telemetría física confirmada"
        : "Pose estimada (sin sensores en hardware)",
    };

    this.acceptedCount += 1;
    this.wssBroadcast = {
      evento,
      comando: comando || evento,
      idComando: Number.isFinite(idComando) ? idComando : 0,
      origen,
      detail: `Vehículo #${msgVehicleId} · ${evento} · ${comando || "OK"} (${origen})`,
      at: now,
    };

    const normalized = {
      evento,
      idVehiculo: msgVehicleId,
      idComando,
      comando,
      origen,
      duracionMs,
      velocidad: payload.velocidad !== undefined ? Number(payload.velocidad) : null,
      isInitialState: evento === "CONEXION_ESTABLECIDA",
    };

    this._emitStatus();
    if (!normalized.isInitialState && (comando || evento === "VELOCIDAD_ACTUALIZADA")) {
      this._onValidCommandEvent(normalized);
    }
    return { accepted: true, reason: "OK", normalized };
  }

  _emitStatus() {
    this._onStatusUpdate(this.getSnapshot());
  }
}
