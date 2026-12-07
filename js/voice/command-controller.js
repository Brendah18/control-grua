/**
 * @file command-controller.js
 * Máquina de estados determinista de seguridad para control por voz IA (Práctica 5.3).
 *
 * ESTADOS EXPLÍCITOS:
 *   DESARMADO | GRABANDO | INTERPRETANDO | PROPUESTA | CONFIRMADO | ERROR
 */

import { OFFICIAL_CATALOG, VOICE_LIMITS, getCommandByCode } from "./config.js";

const VALID_WORKFLOW_STATES = new Set([
  "DESARMADO",
  "GRABANDO",
  "INTERPRETANDO",
  "PROPUESTA",
  "CONFIRMADO",
  "ERROR",
]);

export class VoiceCommandController {
  constructor({
    catalog = OFFICIAL_CATALOG,
    proposalTtlMs = VOICE_LIMITS.PROPOSAL_TTL_MS,
    nowFn = () => Date.now(),
    setTimerFn = (fn, ms) => setTimeout(fn, ms),
    clearTimerFn = (id) => clearTimeout(id),
    onDispatchReal = async () => ({}),
    onStateChange = () => {},
    onLog = () => {},
  } = {}) {
    this.catalog = catalog;
    this.proposalTtlMs = proposalTtlMs;
    this._now = nowFn;
    this._setTimer = setTimerFn;
    this._clearTimer = clearTimerFn;
    this._onDispatchReal = onDispatchReal;
    this._onStateChange = onStateChange;
    this._onLog = onLog;

    this.mode = "LOCAL"; // "LOCAL" | "REAL"
    this.armed = false;
    this.workflowState = "DESARMADO";
    this.apiOnline = false;
    this.wsOnline = false;
    this.hasSession = false;

    this.pendingProposal = null;
    this.activeCommand = "DETENER";
    this.activeCommandId = 13;
    this.activeUntilTs = null;
    this.inFlight = false;
    this.lastHttpResult = null;
    this.lastDisarmReason = "";

    this._stopEpoch = 0;
    this._pulseTimer = null;
    this._expiryTimer = null;
  }

  getState() {
    const now = this._now();
    const pendingRemainingMs = this.pendingProposal
      ? Math.max(0, this.pendingProposal.expiresAt - now)
      : 0;
    return {
      mode: this.mode,
      armed: this.armed,
      workflowState: this.workflowState,
      apiOnline: this.apiOnline,
      wsOnline: this.wsOnline,
      hasSession: this.hasSession,
      canArmReal: this.apiOnline && this.wsOnline && this.hasSession,
      pendingProposal: this.pendingProposal ? { ...this.pendingProposal } : null,
      pendingRemainingMs,
      activeCommand: this.activeCommand,
      activeCommandId: this.activeCommandId,
      activeUntilTs: this.activeUntilTs,
      inFlight: this.inFlight,
      lastHttpResult: this.lastHttpResult ? { ...this.lastHttpResult } : null,
      lastDisarmReason: this.lastDisarmReason,
    };
  }

  setCatalog(catalog) {
    if (Array.isArray(catalog) && catalog.length > 0) {
      this.catalog = catalog;
    }
  }

  setWorkflowState(nextState) {
    if (!VALID_WORKFLOW_STATES.has(nextState)) return;
    this.workflowState = nextState;
    this._emit();
  }

  updateConnectivity({ apiOnline, wsOnline, hasSession }) {
    const prevWs = this.wsOnline;
    if (typeof apiOnline === "boolean") this.apiOnline = apiOnline;
    if (typeof wsOnline === "boolean") this.wsOnline = wsOnline;
    if (typeof hasSession === "boolean") this.hasSession = hasSession;

    if (this.mode === "REAL" && this.armed) {
      if (!this.apiOnline) {
        this.disarm("API principal fuera de línea", false, "ERROR");
        return;
      }
      if (!this.wsOnline && prevWs) {
        this.disarm("Canal WSS desconectado", this.apiOnline, "ERROR");
        return;
      }
      if (!this.hasSession) {
        this.disarm("Sesión cerrada o expirada", false, "DESARMADO");
        return;
      }
    }
    this._emit();
  }

  setMode(nextMode) {
    const target = nextMode === "REAL" ? "REAL" : "LOCAL";
    if (target === "REAL" && (!this.apiOnline || !this.wsOnline || !this.hasSession)) {
      throw new Error(
        "No se puede pasar a Envío Real sin sesión activa, API AWS disponible y WSS en línea."
      );
    }
    if (this.mode !== target) {
      this._stopEpoch += 1;
      this._clearPulseTimer();
      this._clearExpiryTimer();
      this.pendingProposal = null;
      this.armed = false;
      this.workflowState = "DESARMADO";
      this.activeCommand = "DETENER";
      this.activeCommandId = 13;
      this.activeUntilTs = null;
      this.mode = target;
      this._log(`Modo cambiado a ${target}: propuestas canceladas e inicio DESARMADO.`, "info");
      this._emit();
    }
    return this.getState();
  }

  setArmed(wantArmed) {
    if (!wantArmed) {
      this.disarm("Desarmado manual por el operador", false, "DESARMADO");
      return this.getState();
    }
    if (this.mode === "REAL") {
      if (!this.hasSession) {
        throw new Error("Inicia sesión antes de habilitar envío real.");
      }
      if (!this.apiOnline || !this.wsOnline) {
        throw new Error("No se puede habilitar envío real si API AWS o WSS no están en línea.");
      }
    }
    this.armed = true;
    this.lastDisarmReason = "";
    this.workflowState = this.pendingProposal ? "PROPUESTA" : "DESARMADO";
    this._log(`Control ${this.mode} habilitado. Cada propuesta sigue requiriendo confirmación explícita.`, "warn");
    this._emit();
    return this.getState();
  }

  handleAiError(reason) {
    const wasMovingReal = this.mode === "REAL" && this.activeCommand !== "DETENER" && this.apiOnline;
    this.disarm(reason || "Error de interpretación IA", wasMovingReal, "ERROR");
  }

  propose(validatedProposal) {
    this._clearExpiryTimer();

    if (!validatedProposal || validatedProposal.valido !== true) {
      this.pendingProposal = null;
      this.workflowState = this.armed ? "ERROR" : "DESARMADO";
      const reason = validatedProposal?.motivo || "Propuesta inválida rechazada.";
      this._log(`Propuesta rechazada: ${reason}`, "warn");
      this._emit();
      return null;
    }

    const catalogEntry = getCommandByCode(validatedProposal.codigo, this.catalog);
    if (!catalogEntry) {
      this.pendingProposal = null;
      this.workflowState = "ERROR";
      this._log(`Propuesta descartada: código '${validatedProposal.codigo}' fuera de catálogo.`, "error");
      this._emit();
      return null;
    }

    const now = this._now();
    this.pendingProposal = {
      ...validatedProposal,
      id_comando: catalogEntry.id_comando,
      etiqueta: catalogEntry.etiqueta,
      icono: catalogEntry.icono || "🎛️",
      discreto: Boolean(catalogEntry.discreto),
      createdAt: now,
      expiresAt: now + this.proposalTtlMs,
    };
    this.workflowState = "PROPUESTA";

    this._expiryTimer = this._setTimer(() => {
      if (this.pendingProposal && this._now() >= this.pendingProposal.expiresAt) {
        const expiredCode = this.pendingProposal.codigo;
        this.pendingProposal = null;
        if (this.workflowState === "PROPUESTA") {
          this.workflowState = "DESARMADO";
        }
        this._log(`Propuesta '${expiredCode}' venció sin confirmación (${Math.round(this.proposalTtlMs / 1000)} s).`, "warn");
        this._emit();
      }
    }, this.proposalTtlMs + 30);

    this._log(
      `Propuesta lista para confirmar: ${catalogEntry.etiqueta} (${this.pendingProposal.duracion_ms} ms) — aún NO ejecutada.`,
      "info"
    );
    this._emit();
    return { ...this.pendingProposal };
  }

  cancelProposal(reason = "Descartada por el operador") {
    this._clearExpiryTimer();
    if (!this.pendingProposal) return false;
    const prev = this.pendingProposal.codigo;
    this.pendingProposal = null;
    if (this.workflowState === "PROPUESTA") {
      this.workflowState = "DESARMADO";
    }
    this._log(`Propuesta '${prev}' descartada (${reason}).`, "info");
    this._emit();
    return true;
  }

  async confirmProposal() {
    if (!this.pendingProposal) {
      throw new Error("No hay ninguna propuesta vigente por confirmar.");
    }

    const now = this._now();
    if (now > this.pendingProposal.expiresAt) {
      this.pendingProposal = null;
      this._clearExpiryTimer();
      this.workflowState = "ERROR";
      this._emit();
      throw new Error("La propuesta expiró por seguridad. Graba una nueva instrucción.");
    }

    if (this.inFlight) {
      throw new Error("Hay un envío en curso. Espera la respuesta o presiona DETENER.");
    }

    if (!this.armed) {
      throw new Error("El sistema está DESARMADO. Pulsa «Habilitar envío» antes de confirmar.");
    }

    const proposal = { ...this.pendingProposal };
    this.pendingProposal = null;
    this._clearExpiryTimer();

    if (proposal.codigo === "DETENER" || proposal.id_comando === 13) {
      return this.triggerEmergencyStop("Confirmación explícita de propuesta DETENER");
    }

    this._clearPulseTimer();
    const reqEpoch = this._stopEpoch;

    if (this.mode === "LOCAL") {
      this.activeCommand = proposal.codigo;
      this.activeCommandId = proposal.id_comando;
      this.activeUntilTs = proposal.discreto ? null : this._now() + proposal.duracion_ms;
      this.workflowState = "CONFIRMADO";
      this.lastHttpResult = {
        simulated: true,
        accepted: true,
        status: 200,
        id_comando: proposal.id_comando,
        codigo: proposal.codigo,
        duracion_ms: proposal.duracion_ms,
        timestamp: new Date(this._now()).toISOString(),
        detail: "Simulación local (sin tráfico REST hacia AWS)",
      };
      this._log(
        `[LOCAL] Confirmado: ${proposal.etiqueta} (${proposal.duracion_ms} ms simulados).`,
        "success"
      );
      this._emit();

      if (!proposal.discreto && proposal.duracion_ms > 0) {
        this._pulseTimer = this._setTimer(() => {
          if (this._stopEpoch !== reqEpoch) return;
          this.activeCommand = "DETENER";
          this.activeCommandId = 13;
          this.activeUntilTs = null;
          this._log(`[LOCAL] Fin de duración (${proposal.duracion_ms} ms) → retorno simulado a DETENER.`, "info");
          this._emit();
        }, proposal.duracion_ms);
      }
      return this.lastHttpResult;
    }

    if (!this.apiOnline || !this.wsOnline || !this.hasSession) {
      this.disarm("Canal real no disponible al confirmar", false, "ERROR");
      throw new Error("Canal API/WSS no disponible. Sistema desarmado; no se reenviará automáticamente.");
    }

    this.inFlight = true;
    this._emit();

    try {
      const response = await this._onDispatchReal({
        id_comando: proposal.id_comando,
        codigo: proposal.codigo,
        origen: VOICE_LIMITS.ORIGIN_TAG,
        duracion_ms: proposal.duracion_ms,
        propuesta_id: proposal.propuesta_id,
      });

      if (this._stopEpoch !== reqEpoch) {
        this._log(
          `[SEGURIDAD] Respuesta HTTP tardía de ${proposal.codigo} ignorada tras DETENER/desarme.`,
          "warn"
        );
        return { ignoredAfterStop: true, accepted: false, codigo: proposal.codigo };
      }

      this.activeCommand = proposal.codigo;
      this.activeCommandId = proposal.id_comando;
      this.activeUntilTs = proposal.discreto ? null : this._now() + proposal.duracion_ms;
      this.workflowState = "CONFIRMADO";
      this.lastHttpResult = {
        simulated: false,
        accepted: true,
        status: response?.status || 200,
        latencyMs: response?.latencyMs || 0,
        id_comando: proposal.id_comando,
        codigo: proposal.codigo,
        duracion_ms: proposal.duracion_ms,
        timestamp: new Date(this._now()).toISOString(),
        detail: `HTTP ${response?.status || 200} aceptado · origen ${VOICE_LIMITS.ORIGIN_TAG}`,
      };
      this._log(
        `[REAL HTTP ${this.lastHttpResult.status}] Aceptado ${proposal.etiqueta} (${this.lastHttpResult.latencyMs} ms).`,
        "success"
      );

      if (!proposal.discreto && proposal.duracion_ms > 0) {
        this._pulseTimer = this._setTimer(() => {
          if (this._stopEpoch !== reqEpoch) return;
          if (this.mode === "REAL" && this.armed && this.apiOnline) {
            this._sendStopQuietly(`Fin de duración acotada (${proposal.duracion_ms} ms)`).catch(() => {});
          }
        }, proposal.duracion_ms);
      }

      return this.lastHttpResult;
    } catch (err) {
      if (this._stopEpoch !== reqEpoch) {
        return { ignoredAfterStop: true, accepted: false, codigo: proposal.codigo };
      }
      this.lastHttpResult = {
        simulated: false,
        accepted: false,
        status: err?.status || 0,
        id_comando: proposal.id_comando,
        codigo: proposal.codigo,
        timestamp: new Date(this._now()).toISOString(),
        detail: err?.message || "Error HTTP al enviar comando",
      };
      this.disarm(`Fallo HTTP (${this.lastHttpResult.detail})`, this.apiOnline, "ERROR");
      throw err;
    } finally {
      this.inFlight = false;
      this._emit();
    }
  }

  async triggerEmergencyStop(reason = "Botón DETENER prioritario (sin IA)") {
    this._stopEpoch += 1;
    this._clearPulseTimer();
    this._clearExpiryTimer();
    this.pendingProposal = null;
    this.activeCommand = "DETENER";
    this.activeCommandId = 13;
    this.activeUntilTs = null;
    this.workflowState = this.armed ? "CONFIRMADO" : "DESARMADO";

    if (this.mode === "LOCAL") {
      this.lastHttpResult = {
        simulated: true,
        accepted: true,
        status: 200,
        id_comando: 13,
        codigo: "DETENER",
        duracion_ms: 0,
        timestamp: new Date(this._now()).toISOString(),
        detail: `STOP local directo sin IA (${reason})`,
      };
      this._log(`[STOP DIRECTO LOCAL] ${reason}`, "danger");
      this._emit();
      return this.lastHttpResult;
    }

    if (!this.apiOnline) {
      this.armed = false;
      this.workflowState = "ERROR";
      this.lastDisarmReason = `STOP sin canal API (${reason})`;
      this._log(`[STOP] API fuera de línea: sistema desarmado.`, "danger");
      this._emit();
      return { accepted: false, id_comando: 13, codigo: "DETENER", detail: "API fuera de línea" };
    }

    return this._sendStopQuietly(reason);
  }

  async _sendStopQuietly(reason) {
    try {
      const response = await this._onDispatchReal({
        id_comando: 13,
        codigo: "DETENER",
        origen: VOICE_LIMITS.ORIGIN_STOP_TAG,
        duracion_ms: 0,
        propuesta_id: "stop_directo",
      });
      this.activeCommand = "DETENER";
      this.activeCommandId = 13;
      this.activeUntilTs = null;
      this.lastHttpResult = {
        simulated: false,
        accepted: true,
        status: response?.status || 200,
        latencyMs: response?.latencyMs || 0,
        id_comando: 13,
        codigo: "DETENER",
        duracion_ms: 0,
        timestamp: new Date(this._now()).toISOString(),
        detail: `STOP directo HTTP ${response?.status || 200} sin IA`,
      };
      this._log(`[STOP DIRECTO HTTP ${this.lastHttpResult.status}] ${reason} (${this.lastHttpResult.latencyMs} ms)`, "danger");
      this._emit();
      return this.lastHttpResult;
    } catch (err) {
      this.armed = false;
      this.workflowState = "ERROR";
      this.lastDisarmReason = `Error enviando STOP: ${err?.message || "desconocido"}`;
      this._log(`[ERROR STOP] ${this.lastDisarmReason} — sistema desarmado.`, "danger");
      this._emit();
      return { accepted: false, id_comando: 13, codigo: "DETENER", detail: this.lastDisarmReason };
    }
  }

  disarm(reason, requestStopIfChannelAvailable = true, nextState = "DESARMADO") {
    const wasArmed = this.armed;
    const wasMoving = this.activeCommand !== "DETENER";
    this._stopEpoch += 1;
    this._clearPulseTimer();
    this._clearExpiryTimer();
    this.pendingProposal = null;
    this.armed = false;
    this.workflowState = VALID_WORKFLOW_STATES.has(nextState) ? nextState : "DESARMADO";
    this.activeCommand = "DETENER";
    this.activeCommandId = 13;
    this.activeUntilTs = null;
    this.lastDisarmReason = reason;

    if (wasArmed || wasMoving || nextState === "ERROR") {
      this._log(`[DESARMADO] ${reason}. Cola de reenvío: VACÍA.`, "warn");
    }

    if (requestStopIfChannelAvailable && this.mode === "REAL" && this.apiOnline && (wasArmed || wasMoving)) {
      this._sendStopQuietly(`Desarme seguro: ${reason}`).catch(() => {});
    } else {
      this._emit();
    }
  }

  _clearPulseTimer() {
    if (this._pulseTimer !== null) {
      this._clearTimer(this._pulseTimer);
      this._pulseTimer = null;
    }
  }

  _clearExpiryTimer() {
    if (this._expiryTimer !== null) {
      this._clearTimer(this._expiryTimer);
      this._expiryTimer = null;
    }
  }

  _emit() {
    this._onStateChange(this.getState());
  }

  _log(message, level = "info") {
    this._onLog({ message, level, timestamp: new Date(this._now()) });
  }
}
