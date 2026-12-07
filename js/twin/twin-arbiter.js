/**
 * @file twin-arbiter.js
 * Árbitro centralizado de entradas y seguridad del Gemelo Digital (Práctica 5.4).
 *
 * REGLAS DEL PROMPT MAESTRO:
 * 1. Centraliza las 4 entradas: `joystick`, `cv`, `sensores`, `voz` (más el panel local `twin`).
 * 2. Solo UNA fuente activa a la vez; cambiar de fuente dispara `STOP` automático.
 * 3. Las órdenes provenientes de `voz` exigen confirmación explícita (`confirmed === true`).
 * 4. Modo `DEMO` local por defecto: anima el modelo 3D SIN escritura física ni tráfico REST.
 * 5. Modo `REAL` desarmado por defecto (`realArmed = false`); requiere habilitación explícita,
 *    confirmación de watchdog/parada física local, sesión activa, API disponible y WSS conectado.
 * 6. Ante pérdida de WSS en modo `REAL`: desarma de inmediato, detiene visualmente el 3D,
 *    solicita `DETENER` vía REST si sigue accesible y advierte si no puede confirmarse.
 */

export const INPUT_SOURCES = Object.freeze({
  joystick: "Joystick / Botones (4.1)",
  cv: "Visión CV (5.1)",
  sensores: "Giroscopio / Sensores (5.2)",
  voz: "Voz IA (5.3)",
  twin: "Panel Gemelo 3D",
});

export class TwinArbiter {
  constructor({
    onApplyLocal3D = () => {},
    onDispatchReal = async () => ({ ok: true, status: 200 }),
    onStateChange = () => {},
    onLog = () => {},
  } = {}) {
    this._onApplyLocal3D = onApplyLocal3D;
    this._onDispatchReal = onDispatchReal;
    this._onStateChange = onStateChange;
    this._onLog = onLog;

    this.mode = "DEMO"; // "DEMO" | "REAL"
    this.realArmed = false;
    this.watchdogConfirmed = false;
    this.activeSource = "joystick";
    this.apiOnline = false;
    this.wsOnline = false;
    this.hasSession = false;
    this.lastCommand = "DETENER";
    this.lastSource = "joystick";
    this.safetyWarning = "";
  }

  getState() {
    return {
      mode: this.mode,
      realArmed: this.realArmed,
      watchdogConfirmed: this.watchdogConfirmed,
      activeSource: this.activeSource,
      activeSourceLabel: INPUT_SOURCES[this.activeSource] || this.activeSource,
      apiOnline: this.apiOnline,
      wsOnline: this.wsOnline,
      hasSession: this.hasSession,
      canArmReal: this.apiOnline && this.wsOnline && this.hasSession && this.watchdogConfirmed,
      lastCommand: this.lastCommand,
      lastSource: this.lastSource,
      safetyWarning: this.safetyWarning,
    };
  }

  setWatchdogConfirmed(confirmed) {
    this.watchdogConfirmed = Boolean(confirmed);
    if (!this.watchdogConfirmed && this.realArmed) {
      this.disarmReal("Confirmación de watchdog físico retirada", false);
      return this.getState();
    }
    this._emit();
    return this.getState();
  }

  updateConnectivity({ apiOnline, wsOnline, hasSession } = {}) {
    const prevWs = this.wsOnline;
    if (typeof apiOnline === "boolean") this.apiOnline = apiOnline;
    if (typeof wsOnline === "boolean") this.wsOnline = wsOnline;
    if (typeof hasSession === "boolean") this.hasSession = hasSession;

    if (this.mode === "REAL" && this.realArmed) {
      if (!this.wsOnline && prevWs) {
        this.disarmReal("Pérdida de canal WSS en modo REAL", this.apiOnline);
        return this.getState();
      }
      if (!this.apiOnline) {
        this.disarmReal("API AWS fuera de línea en modo REAL", false);
        return this.getState();
      }
      if (!this.hasSession) {
        this.disarmReal("Sesión cerrada o expirada", false);
        return this.getState();
      }
    }
    this._emit();
    return this.getState();
  }

  /**
   * Cambia la modalidad de entrada activa (una sola a la vez) emitiendo STOP automático al cambiar.
   */
  async selectInputSource(nextSource) {
    const target = nextSource in INPUT_SOURCES ? nextSource : "joystick";
    if (target === this.activeSource) return this.getState();

    const prev = this.activeSource;
    this.activeSource = target;
    await this.triggerPriorityStop(`Cambio de entrada (${prev} → ${target})`);
    this._log(`Entrada activa cambiada a ${INPUT_SOURCES[target]} (STOP automático aplicado).`, "info");
    this._emit();
    return this.getState();
  }

  async setMode(nextMode) {
    const target = nextMode === "REAL" ? "REAL" : "DEMO";
    if (this.mode === target) return this.getState();

    // Siempre desarmar y parar al cambiar entre DEMO y REAL
    await this.triggerPriorityStop(`Cambio de modo (${this.mode} → ${target})`);
    this.mode = target;
    this.realArmed = false;
    this.safetyWarning = "";
    this._log(
      target === "REAL"
        ? "Modo REAL seleccionado (inicia DESARMADO; confirma watchdog físico y habilita explícitamente)."
        : "Modo DEMO local activo (animación 3D pura sin escritura física a AWS).",
      "info"
    );
    this._emit();
    return this.getState();
  }

  setRealArmed(wantArmed) {
    if (!wantArmed) {
      this.disarmReal("Desarmado manual por el operador", false);
      return this.getState();
    }
    if (this.mode !== "REAL") {
      throw new Error("Cambia primero a modo REAL antes de habilitar envío físico.");
    }
    if (!this.watchdogConfirmed) {
      throw new Error("Confirma que existe watchdog físico y parada local independiente antes de armar REAL.");
    }
    if (!this.hasSession || !this.apiOnline || !this.wsOnline) {
      throw new Error("Modo REAL requiere sesión autenticada, API AWS disponible y WSS conectado.");
    }

    this.realArmed = true;
    this.safetyWarning = "";
    this._log("Modo REAL ARMADO y supervisado. El gemelo se animará a partir de eventos WSS válidos.", "warn");
    this._emit();
    return this.getState();
  }

  /**
   * Procesa una orden desde cualquiera de las 4 fuentes centralizadas.
   */
  async submitCommand({
    source = this.activeSource,
    codigo = "DETENER",
    durationMs = 950,
    origen = "",
    confirmed = true,
  } = {}) {
    const cleanCmd = String(codigo || "DETENER").trim().toUpperCase().replace(/\s+/g, "_");

    // STOP siempre tiene máxima prioridad desde cualquier fuente
    if (cleanCmd === "DETENER" || cleanCmd === "STOP") {
      return this.triggerPriorityStop(`DETENER desde ${INPUT_SOURCES[source] || source}`);
    }

    // Regla estricta: Voz IA requiere confirmación explícita
    if (source === "voz" && confirmed !== true) {
      throw new Error("Bloqueo de seguridad: los comandos de Voz IA requieren confirmación humana explícita.");
    }

    // Una sola entrada activa a la vez: si cambia de fuente, detener antes
    if (source !== this.activeSource && source in INPUT_SOURCES) {
      await this.selectInputSource(source);
    }

    this.lastCommand = cleanCmd;
    this.lastSource = source;

    // MODO DEMO: 100 % local, CERO tráfico REST ni escritura física
    if (this.mode === "DEMO") {
      this._onApplyLocal3D({
        codigo: cleanCmd,
        durationMs,
        origen: origen || `DEMO-${source.toUpperCase()}`,
        fromWss: false,
      });
      this._log(`[DEMO LOCAL] ${cleanCmd} (${durationMs} ms) vía ${INPUT_SOURCES[source] || source}.`, "success");
      this._emit();
      return { ok: true, simulated: true, codigo: cleanCmd };
    }

    // MODO REAL: exige estar armado y con conectividad completa
    if (!this.realArmed) {
      throw new Error("Modo REAL está DESARMADO. Habilita explícitamente envío REAL o usa modo DEMO.");
    }
    if (!this.apiOnline || !this.wsOnline || !this.hasSession) {
      this.disarmReal("Conectividad perdida al intentar enviar comando REAL", this.apiOnline);
      throw new Error("Conectividad API/WSS no disponible. Sistema desarmado sin reenvío automático.");
    }

    try {
      const res = await this._onDispatchReal({
        codigo: cleanCmd,
        durationMs,
        origen: origen || `GEMELO-${source.toUpperCase()}`.slice(0, 30),
      });
      // Nota: En REAL el gemelo se anima cuando llegue el evento WSS válido (NO solo por HTTP 200)
      this._log(`[REAL HTTP ${res?.status || 200}] Solicitud ${cleanCmd} aceptada; esperando evento WSS...`, "info");
      this._emit();
      return res;
    } catch (err) {
      this.disarmReal(`Error HTTP enviando ${cleanCmd}: ${err?.message || "desconocido"}`, this.apiOnline);
      throw err;
    }
  }

  /**
   * STOP prioritario inmediato: para el modelo 3D al instante y, si está en REAL, intenta STOP vía REST.
   */
  async triggerPriorityStop(reason = "Botón DETENER prioritario") {
    this.lastCommand = "DETENER";
    this._onApplyLocal3D({ codigo: "DETENER", durationMs: 0, origen: "PRIORIDAD-DETENER", isStop: true });

    if (this.mode === "REAL" && (this.realArmed || this.apiOnline)) {
      if (!this.apiOnline) {
        this.safetyWarning = `STOP visual aplicado, pero API inaccesible — verifica parada física local (${reason}).`;
        this._log(`[ADVERTENCIA STOP] ${this.safetyWarning}`, "danger");
        this._emit();
        return { ok: false, unconfirmedStop: true, codigo: "DETENER" };
      }
      try {
        await this._onDispatchReal({
          codigo: "DETENER",
          durationMs: 0,
          origen: "PRIORIDAD-DETENER",
        });
        this.safetyWarning = "";
        this._log(`[STOP REAL] DETENER enviado por REST (${reason}).`, "danger");
        this._emit();
        return { ok: true, codigo: "DETENER" };
      } catch (err) {
        this.safetyWarning = `No se confirmó STOP en servidor (${err?.message || "red"}) — actúa parada física local.`;
        this._log(`[ADVERTENCIA STOP] ${this.safetyWarning}`, "danger");
        this._emit();
        return { ok: false, unconfirmedStop: true, codigo: "DETENER" };
      }
    }

    this._log(`[STOP DEMO] Parada visual inmediata (${reason}).`, "warn");
    this._emit();
    return { ok: true, simulated: true, codigo: "DETENER" };
  }

  disarmReal(reason, requestRestStopIfOnline = true) {
    const wasArmed = this.realArmed;
    this.realArmed = false;
    this.lastCommand = "DETENER";
    this._onApplyLocal3D({ codigo: "DETENER", durationMs: 0, origen: "DESARME-SEGURO", isStop: true });

    if (wasArmed) {
      this.safetyWarning = `REAL desarmado: ${reason}.`;
      this._log(`[DESARMADO] ${reason}. Sin replay automático al reconectar.`, "warn");
    }

    if (requestRestStopIfOnline && this.apiOnline && wasArmed) {
      this._onDispatchReal({
        codigo: "DETENER",
        durationMs: 0,
        origen: "PRIORIDAD-DETENER",
      }).catch((err) => {
        this.safetyWarning = `Desarmado sin confirmación de STOP remoto (${err?.message || "red"}) — verifica parada física.`;
        this._log(`[ADVERTENCIA] ${this.safetyWarning}`, "danger");
        this._emit();
      });
    } else if (!this.apiOnline && wasArmed) {
      this.safetyWarning = `${reason} — STOP remoto no confirmado; verifica parada física local.`;
    }
    this._emit();
  }

  _emit() {
    this._onStateChange(this.getState());
  }

  _log(message, level = "info") {
    this._onLog({ message, level, at: Date.now() });
  }
}
