/**
 * @file voice-integration.js
 * Adaptador modular de Voz IA (Práctica 5.3) integrado como pestaña nativa en EXCAVADORA IOT.
 *
 * PRINCIPIOS SOLID & SEGURIDAD:
 * - Reutiliza los motores puros (`audio-manager.js`, `ai-client.js`, `command-controller.js`).
 * - CERO inyección de HTML crudo: todo texto dinámico usa `textContent` y `createElement`.
 * - Inicia en modo SIMULACIÓN LOCAL y estado DESARMADO; la IA SOLO propone JSON.
 * - Comparte automáticamente la sesión Bearer, API AWS y WSS de EXCAVADORA IOT sin duplicar login.
 * - Libera micrófono, cancela propuestas y desarma al cambiar de pestaña, ocultar pantalla o cerrar sesión.
 */

import {
  DEFAULT_AI_BASE_URL,
  ENDPOINTS,
  LOCAL_AI_BASE_URL,
  OFFICIAL_CATALOG,
  VOICE_LIMITS,
  loadVoiceServiceUrl,
  saveVoiceServiceUrl,
} from "./config.js?v=1.6";
import { AudioManager, extensionFromMime } from "./audio-manager.js";
import {
  VOICE_WAKE_NAME,
  VoiceAIClient,
  hasWakeWord,
  interpretPhraseLocally,
} from "./ai-client.js?v=1.7";
import { VoiceCommandController } from "./command-controller.js";

function formatTime(date = new Date()) {
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function setBadge(el, tone, text) {
  if (!el) return;
  el.textContent = text;
  el.className = `voz-pill voz-pill-${tone}`;
}

export class ExcavatorVoiceController {
  /**
   * @param {object} deps
   * @param {function(object): Promise<object>} deps.onSendCommand Enlace a PlatformApp.executeVoiceCommand
   * @param {function(): string} deps.getAuthToken Obtiene el token Bearer activo de EXCAVADORA IOT
   */
  constructor({ onSendCommand, getAuthToken, onLocalMirror = null }) {
    this.onSendCommand = onSendCommand;
    this.getAuthToken = typeof getAuthToken === "function" ? getAuthToken : () => "";
    this.onLocalMirror = typeof onLocalMirror === "function" ? onLocalMirror : null;
    this._lastMirroredVoiceCmd = "DETENER";
    this._lastMirroredHttpAt = null;
    this.isViewVisible = false;
    this.isInterpreting = false;
    this.aiServiceOnline = false;
    this.activeSpeechRec = null;
    this.lastSpeechTranscript = "";
    this.smartSpeakerActive = false;
    this.smartSpeakerCooldownUntil = 0;
    this.smartSpeakerSpeakingUntil = 0;
    this.userSelectedProvider = false;
    this.userSelectedLocal = false;
    this.aiBaseUrl = loadVoiceServiceUrl();
    this.healthTimer = null;
    this.countdownTimer = null;
    this.catalogTileMap = new Map();

    this.el = {
      // Estado superior y Control Seguro
      badgeIa: document.getElementById("voz-int-badge-ia"),
      badgeMode: document.getElementById("voz-int-badge-mode"),
      badgeState: document.getElementById("voz-int-badge-state"),
      btnModeLocal: document.getElementById("voz-int-mode-local"),
      btnModeReal: document.getElementById("voz-int-mode-real"),
      btnArm: document.getElementById("voz-int-btn-arm"),
      btnStop: document.getElementById("voz-int-btn-stop"),
      activeCmdBadge: document.getElementById("voz-int-active-cmd"),
      fsmNodes: {
        DESARMADO: document.getElementById("voz-fsm-DESARMADO"),
        GRABANDO: document.getElementById("voz-fsm-GRABANDO"),
        INTERPRETANDO: document.getElementById("voz-fsm-INTERPRETANDO"),
        PROPUESTA: document.getElementById("voz-fsm-PROPUESTA"),
        CONFIRMADO: document.getElementById("voz-fsm-CONFIRMADO"),
        ERROR: document.getElementById("voz-fsm-ERROR"),
      },

      // Captura de Voz
      selectProvider: document.getElementById("voz-int-provider"),
      badgeLatency: document.getElementById("voz-int-latency"),
      waveCanvas: document.getElementById("voz-int-wave"),
      lblRecState: document.getElementById("voz-int-rec-state"),
      lblRms: document.getElementById("voz-int-rms"),
      lblTimer: document.getElementById("voz-int-timer"),
      recProgress: document.getElementById("voz-int-rec-bar"),
      btnRecord: document.getElementById("voz-int-btn-record"),
      btnCancelRec: document.getElementById("voz-int-btn-cancel-rec"),
      btnUpload: document.getElementById("voz-int-btn-upload"),
      inputFile: document.getElementById("voz-int-file"),
      selectMic: document.getElementById("voz-int-mic-select"),
      chkWakeWord: document.getElementById("voz-int-chk-wake"),
      chkAutoSend: document.getElementById("voz-int-chk-autosend"),
      btnSmartSpeaker: document.getElementById("voz-int-btn-speaker"),
      alertFallback: document.getElementById("voz-int-fallback-alert"),
      inputPhrase: document.getElementById("voz-int-phrase"),
      btnTestPhrase: document.getElementById("voz-int-btn-test"),

      // Propuesta y Confirmación
      badgeProposal: document.getElementById("voz-int-badge-proposal"),
      lblTranscript: document.getElementById("voz-int-transcript"),
      preJson: document.getElementById("voz-int-json"),
      lblPropCode: document.getElementById("voz-int-prop-code"),
      lblPropDur: document.getElementById("voz-int-prop-dur"),
      lblPropExp: document.getElementById("voz-int-prop-exp"),
      lblPropReason: document.getElementById("voz-int-prop-reason"),
      btnConfirm: document.getElementById("voz-int-btn-confirm"),
      btnDiscard: document.getElementById("voz-int-btn-discard"),
      badgeHttp: document.getElementById("voz-int-http-badge"),
      lblHttpDetail: document.getElementById("voz-int-http-detail"),
      badgeWsEvent: document.getElementById("voz-int-ws-badge"),
      lblWsDetail: document.getElementById("voz-int-ws-detail"),

      // Columna derecha: Bitácora arriba, Servicio IA colapsable, Catálogo abajo
      logList: document.getElementById("voz-int-log-list"),
      btnClearLog: document.getElementById("voz-int-btn-clearlog"),
      inputAiUrl: document.getElementById("voz-int-ai-url"),
      inputAuxToken: document.getElementById("voz-int-aux-token"),
      btnUseLocalAi: document.getElementById("voz-int-use-local"),
      btnUseEc2Ai: document.getElementById("voz-int-use-ec2"),
      btnSaveAiUrl: document.getElementById("voz-int-save-ai"),
      btnCheckAi: document.getElementById("voz-int-check-ai"),
      linkAiSwagger: document.getElementById("voz-int-ai-swagger"),
      catalogGrid: document.getElementById("voz-int-catalog-grid"),
    };

    this.aiClient = new VoiceAIClient({ aiBaseUrl: this.aiBaseUrl });

    this.controller = new VoiceCommandController({
      catalog: OFFICIAL_CATALOG,
      onDispatchReal: async (payload) => {
        if (typeof this.onSendCommand !== "function") {
          throw new Error("Adaptador de EXCAVADORA IOT no disponible.");
        }
        return this.onSendCommand(payload);
      },
      onStateChange: (state) => this.renderControllerState(state),
      onLog: ({ message, level, timestamp }) => this.log(message, level, null, timestamp),
    });

    this.audioManager = new AudioManager({
      canvas: this.el.waveCanvas,
      onProgress: ({ elapsedMs, maxDurationMs, rms }) => this.renderRecordingProgress(elapsedMs, maxDurationMs, rms),
      onStateChange: ({ recording, mimeType }) => this.renderRecordingToggle(recording, mimeType),
    });
  }

  init() {
    if (!this.el.btnRecord || !this.el.catalogGrid) return;
    if (this.el.inputAiUrl) this.el.inputAiUrl.value = this.aiBaseUrl;
    this.updateSwaggerLink();
    this.buildCatalogGrid();
    this.bindEvents();
    this.bindLifecycleHooks();
    this.checkMicrophoneCapabilities();
    this.renderControllerState(this.controller.getState());
    this.log("Módulo Voz IA listo en Simulación Local y DESARMADO.", "info");
  }

  setViewActive(active) {
    this.isViewVisible = Boolean(active);
    if (this.isViewVisible) {
      this.syncSessionStatus();
      this.ensureRealModeIfReady();
      this.checkAiHealth().catch(() => {});
      this.refreshMicrophones().catch(() => {});
      this.startHealthPolling();
    } else {
      this.stopHealthPolling();
      this.deactivateSafely("Cambio de pestaña en EXCAVADORA IOT");
    }
  }

  ensureRealModeIfReady() {
    if (this.userSelectedLocal) return this.controller.getState();
    this.syncSessionStatus();
    let st = this.controller.getState();
    if (!st.canArmReal) return st;
    if (st.mode !== "REAL") {
      try {
        this.controller.setMode("REAL");
      } catch {
        return st;
      }
      st = this.controller.getState();
    }
    if (!st.armed) {
      try {
        this.controller.setArmed(true);
      } catch {
        // noop
      }
      st = this.controller.getState();
    }
    return st;
  }

  setChannelHealth({ apiAvailable, wsAvailable, hasSession } = {}) {
    const patch = {};
    if (typeof apiAvailable === "boolean") patch.apiOnline = apiAvailable;
    if (typeof wsAvailable === "boolean") patch.wsOnline = wsAvailable;
    if (typeof hasSession === "boolean") patch.hasSession = hasSession;
    else patch.hasSession = Boolean(this.getEffectiveToken());
    this.controller.updateConnectivity(patch);
    if (this.isViewVisible) {
      this.ensureRealModeIfReady();
    }
  }

  syncSessionStatus() {
    this.controller.updateConnectivity({ hasSession: Boolean(this.getEffectiveToken()) });
  }

  getEffectiveToken() {
    const manual = this.el.inputAuxToken ? String(this.el.inputAuxToken.value || "").trim() : "";
    if (manual) return manual;
    return String(this.getAuthToken() || "").trim();
  }

  recordWsEvent(payload) {
    if (!payload || typeof payload !== "object") return;
    const evento = String(payload.evento || "").toUpperCase();
    if (evento === "PING") return;

    const cmd = payload.estado?.comando || payload.comando || evento || "EVENTO";
    const idCmd = payload.estado?.id_comando ?? payload.id_comando ?? "—";
    const vehId = payload.id_vehiculo ?? payload.estado?.id_vehiculo ?? 1;

    setBadge(this.el.badgeWsEvent, evento === "CONEXION_ESTABLECIDA" ? "sky" : "ok", `${evento} · ${cmd}`);
    if (this.el.lblWsDetail) {
      this.el.lblWsDetail.textContent = `Vehículo #${vehId} · ID ${idCmd} · ${formatTime()}`;
    }
    if (this.isViewVisible && evento !== "CONEXION_ESTABLECIDA") {
      this.log(`[WSS] ${evento} · ${cmd} (ID ${idCmd})`, "info");
    }
  }

  deactivateSafely(reason = "Desactivación segura") {
    this.stopSmartSpeaker(reason);
    this.stopBrowserSpeechCapture();
    if (this.smartSpeakerActive) {
      this.stopSmartSpeaker("Grabación manual");
    }

    if (this.audioManager.isRecording) {
      this.audioManager.cancelRecording();
    }
    this.isInterpreting = false;
    this.stopCountdown();
    this.controller.cancelProposal(reason);
    const st = this.controller.getState();
    if (st.armed || st.activeCommand !== "DETENER") {
      this.controller.disarm(reason, st.mode === "REAL", "DESARMADO");
    }
  }

  buildCatalogGrid() {
    if (!this.el.catalogGrid) return;
    this.el.catalogGrid.textContent = "";
    this.catalogTileMap.clear();

    for (const item of OFFICIAL_CATALOG) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "voz-cat-tile";
      btn.dataset.cmd = item.nombre;
      btn.title = `Probar: «${item.ejemplo}»`;

      const top = document.createElement("div");
      top.className = "voz-cat-top";

      const leftGroup = document.createElement("div");
      leftGroup.className = "voz-cat-left";

      const idSpan = document.createElement("span");
      idSpan.className = "voz-cat-id";
      idSpan.textContent = String(item.id_comando).padStart(2, "0");

      const codeSpan = document.createElement("span");
      codeSpan.className = "voz-cat-code";
      codeSpan.textContent = item.nombre;

      leftGroup.append(idSpan, codeSpan);

      const iconSpan = document.createElement("span");
      iconSpan.className = "voz-cat-icon";
      iconSpan.textContent = item.icono;

      top.append(leftGroup, iconSpan);

      const saySpan = document.createElement("div");
      saySpan.className = "voz-cat-say";
      saySpan.textContent = item.decir;

      btn.append(top, saySpan);
      btn.addEventListener("click", () => {
        const prefix = this.isWakeWordRequired() ? `${VOICE_WAKE_NAME}, ` : "";
        const phraseText = `${prefix}${item.ejemplo.charAt(0).toLowerCase()}${item.ejemplo.slice(1)}`;
        if (this.el.inputPhrase) this.el.inputPhrase.value = phraseText;
        this.runLocalPhraseTest(phraseText);
      });

      this.el.catalogGrid.appendChild(btn);
      this.catalogTileMap.set(item.nombre, btn);
    }
  }

  bindEvents() {
    this.el.btnModeLocal?.addEventListener("click", () => {
      try {
        this.userSelectedLocal = true;
        this.controller.setMode("LOCAL");
      } catch (err) {
        this.log(err.message, "warn");
      }
    });

    this.el.btnModeReal?.addEventListener("click", () => {
      try {
        this.userSelectedLocal = false;
        this.syncSessionStatus();
        this.controller.setMode("REAL");
        if (!this.controller.getState().armed) {
          this.controller.setArmed(true);
        }
      } catch (err) {
        this.log(err.message, "warn");
      }
    });

    this.el.btnArm?.addEventListener("click", () => {
      try {
        this.syncSessionStatus();
        const st = this.controller.getState();
        this.controller.setArmed(!st.armed);
      } catch (err) {
        this.log(err.message, "warn");
      }
    });

    this.el.btnStop?.addEventListener("click", () => {
      this.handlePriorityStop("Botón DETENER en Voz IA");
    });

    this.el.selectProvider?.addEventListener("change", () => {
      this.userSelectedProvider = true;
    });

    this.el.btnRecord?.addEventListener("click", () => this.handleRecordButton());
    this.el.btnSmartSpeaker?.addEventListener("click", () => this.toggleSmartSpeaker());
    this.el.btnCancelRec?.addEventListener("click", () => {
      this.stopBrowserSpeechCapture();
      this.audioManager.cancelRecording();
      this.controller.setWorkflowState("DESARMADO");
      this.log("Grabación cancelada.", "warn");
    });

    this.el.btnUpload?.addEventListener("click", () => {
      if (this.el.inputFile) {
        this.el.inputFile.value = "";
        this.el.inputFile.click();
      }
    });

    this.el.inputFile?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      await this.handleUploadedAudio(file);
    });

    this.el.btnTestPhrase?.addEventListener("click", () => {
      this.runLocalPhraseTest(this.el.inputPhrase?.value || "");
    });

    this.el.inputPhrase?.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        this.runLocalPhraseTest(this.el.inputPhrase?.value || "");
      }
    });

    this.el.btnConfirm?.addEventListener("click", () => this.handleConfirmProposal());
    this.el.btnDiscard?.addEventListener("click", () => {
      this.controller.cancelProposal("Descartada manualmente");
    });

    this.el.btnClearLog?.addEventListener("click", () => {
      if (this.el.logList) this.el.logList.textContent = "";
    });

    this.el.btnUseLocalAi?.addEventListener("click", () => {
      if (this.el.inputAiUrl) this.el.inputAiUrl.value = LOCAL_AI_BASE_URL;
      this.applyAiBaseUrl(LOCAL_AI_BASE_URL);
    });

    this.el.btnUseEc2Ai?.addEventListener("click", () => {
      if (this.el.inputAiUrl) this.el.inputAiUrl.value = DEFAULT_AI_BASE_URL;
      this.applyAiBaseUrl(DEFAULT_AI_BASE_URL);
    });

    this.el.btnSaveAiUrl?.addEventListener("click", () => {
      this.applyAiBaseUrl(this.el.inputAiUrl?.value || "");
    });

    this.el.btnCheckAi?.addEventListener("click", () => {
      this.checkAiHealth(true).catch(() => {});
    });
  }

  bindLifecycleHooks() {
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && this.isViewVisible) {
        this.deactivateSafely("Pestaña oculta");
      }
    });

    window.addEventListener("pagehide", () => {
      this.deactivateSafely("Cierre o cambio de página");
    });

    window.addEventListener("keydown", (e) => {
      if (!this.isViewVisible) return;
      const tag = (e.target?.tagName || "").toUpperCase();
      const isTyping = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

      if (e.key === "Escape") {
        e.preventDefault();
        this.handlePriorityStop("Atajo Esc");
        return;
      }
      if (isTyping) return;

      if (e.code === "Space") {
        e.preventDefault();
        this.handlePriorityStop("Atajo Espacio");
      } else if (e.key.toLowerCase() === "m") {
        e.preventDefault();
        this.handleRecordButton();
      } else if (e.key === "Enter" && this.el.btnConfirm && !this.el.btnConfirm.disabled) {
        e.preventDefault();
        this.handleConfirmProposal();
      } else if (e.key.toLowerCase() === "x" && this.controller.getState().pendingProposal) {
        e.preventDefault();
        this.controller.cancelProposal("Atajo X");
      }
    });
  }

  applyAiBaseUrl(rawUrl) {
    try {
      const saved = saveVoiceServiceUrl(rawUrl);
      this.aiBaseUrl = saved;
      this.aiClient.setBaseUrl(saved);
      this.updateSwaggerLink();
      this.log(`Servicio de Voz IA configurado en ${saved}.`, "info");
      this.checkAiHealth(true).catch(() => {});
    } catch (err) {
      this.log(err.message, "error");
    }
  }

  updateSwaggerLink() {
    if (this.el.linkAiSwagger) {
      this.el.linkAiSwagger.href = `${this.aiBaseUrl}${ENDPOINTS.AI_DOCS}`;
    }
  }

  startHealthPolling() {
    this.stopHealthPolling();
    this.healthTimer = window.setInterval(() => {
      if (this.isViewVisible && !document.hidden) {
        this.checkAiHealth(false).catch(() => {});
      }
    }, VOICE_LIMITS.HEALTH_POLL_INTERVAL_MS);
  }

  stopHealthPolling() {
    if (this.healthTimer !== null) {
      window.clearInterval(this.healthTimer);
      this.healthTimer = null;
    }
  }

  async checkAiHealth(verbose = false) {
    const res = await this.aiClient.checkHealth();
    this.aiServiceOnline = Boolean(res.online);
    if (res.online) {
      const providers = res.providers || {};
      const ready = Object.entries(providers)
        .filter(([, cfg]) => cfg?.configurado)
        .map(([name]) => name);

      if (!this.userSelectedProvider && this.el.selectProvider && ready.length > 0) {
        const preferred = ready.includes("groq") ? "groq" : ready[0];
        if (this.el.selectProvider.value !== preferred) {
          this.el.selectProvider.value = preferred;
        }
      }

      const label = ready.length > 0
        ? `IA: ${ready.map((r) => r.toUpperCase()).join("/")} listo`
        : "IA: Sin clave";
      setBadge(this.el.badgeIa, ready.length > 0 ? "ok" : "warn", label);
      if (verbose) {
        this.log(`Servicio IA en línea (${res.latencyMs} ms) · motores: ${ready.join(", ") || "ninguno"}.`, "success");
      }
    } else {
      const hasWebSpeech = Boolean(
        typeof window !== "undefined" && (window.SpeechRecognition || window.webkitSpeechRecognition)
      );
      setBadge(
        this.el.badgeIa,
        hasWebSpeech ? "sky" : "warn",
        hasWebSpeech ? `IA: ${VOICE_WAKE_NAME} (Navegador)` : "IA: Fuera de línea"
      );
      if (verbose) {
        this.log(
          hasWebSpeech
            ? `Servicio :8001 apagado; usando reconocimiento de voz del navegador para «${VOICE_WAKE_NAME}».`
            : `${res.detail} (${this.aiBaseUrl}). Puedes usar frases de prueba.`,
          hasWebSpeech ? "info" : "warn"
        );
      }
    }
  }

  checkMicrophoneCapabilities() {
    const cap = this.audioManager.capabilities;
    if (!cap.supported) {
      if (this.el.alertFallback) {
        this.el.alertFallback.textContent = !cap.secure
          ? "Micrófono bloqueado: requiere HTTPS o localhost. Puedes usar frases de prueba o subir audio."
          : "Este navegador no soporta grabación directa. Usa frases de prueba o sube un clip de audio.";
        this.el.alertFallback.classList.remove("d-none");
      }
      if (this.el.btnRecord) this.el.btnRecord.disabled = true;
    }
  }

  async refreshMicrophones() {
    if (!this.el.selectMic) return;
    const inputs = await this.audioManager.listAudioInputs();
    const prev = this.el.selectMic.value;
    this.el.selectMic.textContent = "";

    const autoOpt = document.createElement("option");
    autoOpt.value = "";
    autoOpt.textContent = inputs.length > 0
      ? `Automático (${inputs.length} micrófono${inputs.length === 1 ? "" : "s"})`
      : "Sin micrófono detectado (usa Subir audio o frase)";
    this.el.selectMic.appendChild(autoOpt);

    for (const dev of inputs) {
      const opt = document.createElement("option");
      opt.value = dev.deviceId;
      opt.textContent = dev.label;
      this.el.selectMic.appendChild(opt);
    }
    if (prev && inputs.some((d) => d.deviceId === prev)) {
      this.el.selectMic.value = prev;
    }
  }

  speakMiniReply(text) {
    if (typeof window === "undefined" || !("speechSynthesis" in window) || !text) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = "es-MX";
      utter.rate = 1.06;
      utter.pitch = 1.12;
      this.smartSpeakerSpeakingUntil = Date.now() + Math.min(2800, Math.max(900, text.length * 60));
      const resumeIfNeeded = () => {
        this.smartSpeakerSpeakingUntil = 0;
        if (this.smartSpeakerActive && !this.activeSpeechRec && this.isViewVisible && !document.hidden) {
          window.setTimeout(() => this._launchSmartSpeakerListener(), 250);
        }
      };
      utter.onend = resumeIfNeeded;
      utter.onerror = resumeIfNeeded;
      window.speechSynthesis.speak(utter);
    } catch {
      this.smartSpeakerSpeakingUntil = 0;
    }
  }

  toggleSmartSpeaker() {
    if (this.smartSpeakerActive) {
      this.stopSmartSpeaker("Apagada manualmente");
    } else {
      this.startSmartSpeaker();
    }
  }

  startSmartSpeaker() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      this.log("Tu navegador no soporta escucha continua. Usa Chrome o Edge en HTTPS.", "warn");
      return;
    }
    if (this.smartSpeakerActive) {
      this.stopSmartSpeaker("Grabación manual");
    }

    if (this.audioManager.isRecording) {
      this.audioManager.cancelRecording();
    }
    this.stopBrowserSpeechCapture();

    // Auto-activar Envío Real + Armar cuando haya red/WSS para mover el carrito físico en 1 clic
    const st = this.ensureRealModeIfReady();
    if (!st.armed) {
      try {
        this.controller.setArmed(true);
      } catch {
        // si falta red en Envío Real, avisará abajo
      }
    }

    this.smartSpeakerActive = true;
    this.renderSmartSpeakerButton();
    const modeLabel = st.mode === "REAL" && st.armed ? "ENVÍO REAL" : "SIMULACIÓN LOCAL";
    if (this.el.lblRecState) {
      this.el.lblRecState.textContent = `🔊 Bocina «${VOICE_WAKE_NAME}» (${modeLabel}) escuchando... Di «${VOICE_WAKE_NAME}, avanza»`;
    }
    this.log(`🔊 Bocina inteligente «${VOICE_WAKE_NAME}» ACTIVADA en ${modeLabel}. Di «${VOICE_WAKE_NAME}, ...».`, "success");
    this.speakMiniReply(
      st.mode === "REAL" && st.armed
        ? `Hola, soy ${VOICE_WAKE_NAME}. Modo real activo, lista para tus órdenes.`
        : `Hola, soy ${VOICE_WAKE_NAME}. Modo local de prueba, lista para tus órdenes.`
    );
    this._launchSmartSpeakerListener();
  }

  stopSmartSpeaker(reason = "") {
    if (!this.smartSpeakerActive) return;
    this.smartSpeakerActive = false;
    this.stopBrowserSpeechCapture();
    this.renderSmartSpeakerButton();
    if (this.el.lblRecState && !this.audioManager.isRecording) {
      this.el.lblRecState.textContent = "Micrófono listo";
    }
    if (reason) {
      this.log(`🔇 Bocina «${VOICE_WAKE_NAME}» apagada (${reason}).`, "info");
    }
  }

  renderSmartSpeakerButton() {
    if (!this.el.btnSmartSpeaker) return;
    this.el.btnSmartSpeaker.classList.toggle("is-armed", this.smartSpeakerActive);
    this.el.btnSmartSpeaker.setAttribute("aria-pressed", String(this.smartSpeakerActive));
    this.el.btnSmartSpeaker.textContent = this.smartSpeakerActive
      ? `🔊 Bocina «${VOICE_WAKE_NAME}» ACTIVA (Apagar)`
      : `🔊 Bocina «${VOICE_WAKE_NAME}»`;
  }

  _launchSmartSpeakerListener() {
    if (!this.smartSpeakerActive || !this.isViewVisible || document.hidden) return;
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) return;

    if (this.activeSpeechRec) {
      try {
        this.activeSpeechRec.onend = null;
        this.activeSpeechRec.onerror = null;
        this.activeSpeechRec.abort();
      } catch { /* noop */ }
      this.activeSpeechRec = null;
    }

    const waitSpeakingMs = (this.smartSpeakerSpeakingUntil || 0) - Date.now();
    if (waitSpeakingMs > 0) {
      window.setTimeout(() => this._launchSmartSpeakerListener(), waitSpeakingMs + 160);
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.lang = "es-MX";
      rec.continuous = true;
      rec.interimResults = true;
      this.activeSpeechRec = rec;

      rec.onstart = () => {
        this.smartSpeakerStartRetries = 0;
      };

      rec.onresult = (event) => {
        if (!this.smartSpeakerActive) return;
        const now = Date.now();
        if (now < this.smartSpeakerSpeakingUntil || now < this.smartSpeakerCooldownUntil) return;

        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const res = event.results[i];
          const text = String(res?.[0]?.transcript || "").trim();
          if (!text) continue;

          if (this.el.lblTranscript) {
            this.el.lblTranscript.textContent = `«${text}»`;
          }

          if (!res.isFinal) continue;

          // Como bocina inteligente: si no dice "Mini", ignorar plática ajena en silencio
          if (this.isWakeWordRequired() && !hasWakeWord(text)) {
            continue;
          }

          this.smartSpeakerCooldownUntil = Date.now() + 900;
          // En móvil, liberar escucha mientras Mini responde y ejecuta, luego onend/speakMiniReply reanuda
          try {
            rec.onend = null;
            rec.stop();
          } catch { /* noop */ }
          this.activeSpeechRec = null;
          this._handleSmartSpeakerPhrase(text);
          return;
        }
      };

      rec.onerror = (ev) => {
        if (ev?.error === "not-allowed" || ev?.error === "service-not-allowed") {
          this.stopSmartSpeaker("Permiso de micrófono denegado");
        }
      };

      rec.onend = () => {
        if (this.activeSpeechRec === rec) {
          this.activeSpeechRec = null;
        }
        if (this.smartSpeakerActive && this.isViewVisible && !document.hidden) {
          const delayMs = Math.max(420, (this.smartSpeakerSpeakingUntil || 0) - Date.now() + 180);
          window.setTimeout(() => this._launchSmartSpeakerListener(), delayMs);
        }
      };

      rec.start();
    } catch {
      this.activeSpeechRec = null;
      this.smartSpeakerStartRetries = (this.smartSpeakerStartRetries || 0) + 1;
      if (this.smartSpeakerStartRetries <= 3 && this.smartSpeakerActive && this.isViewVisible) {
        window.setTimeout(() => this._launchSmartSpeakerListener(), 900);
      } else {
        this.stopSmartSpeaker("No se pudo iniciar escucha continua");
      }
    }
  }

  async _handleSmartSpeakerPhrase(phrase) {
    if (this.el.inputPhrase) this.el.inputPhrase.value = phrase;
    const proposal = interpretPhraseLocally(phrase, OFFICIAL_CATALOG, {
      requireWakeWord: this.isWakeWordRequired(),
    });
    if (this.el.badgeLatency) {
      this.el.badgeLatency.textContent = `Latencia: ${proposal.latencia_ms} ms (bocina)`;
    }
    this.renderProposalArtifact(proposal);
    this.controller.propose(proposal);

    if (!proposal.valido) {
      this.log(`[${VOICE_WAKE_NAME}] ${proposal.motivo}`, "warn");
      this.speakMiniReply("No entendí la orden, intenta de nuevo.");
      return;
    }

    const st = this.controller.getState();
    if (st.mode === "REAL" && !st.armed) {
      this.log(`[${VOICE_WAKE_NAME}] Orden lista (${proposal.codigo}), pero falta pulsar «Habilitar envío».`, "warn");
      this.speakMiniReply("Primero pulsa habilitar envío.");
      return;
    }

    const friendly = proposal.codigo.replace(/_/g, " ").toLowerCase();
    this.speakMiniReply(`Entendido, ${friendly}.`);
    await this.handleConfirmProposal();
  }

  startBrowserSpeechCapture() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) return null;
    try {
      const rec = new SpeechRec();
      rec.lang = "es-MX";
      rec.continuous = true;
      rec.interimResults = true;
      this.lastSpeechTranscript = "";
      rec.onresult = (event) => {
        let full = "";
        for (let i = 0; i < event.results.length; i += 1) {
          full += `${event.results[i][0]?.transcript || ""} `;
        }
        const clean = full.trim();
        if (clean) {
          this.lastSpeechTranscript = clean;
          if (this.el.lblTranscript) {
            this.el.lblTranscript.textContent = `«${clean}»`;
          }
        }
      };
      rec.onerror = () => {};
      rec.start();
      this.activeSpeechRec = rec;
      return rec;
    } catch {
      return null;
    }
  }

  stopBrowserSpeechCapture() {
    if (this.activeSpeechRec) {
      try { this.activeSpeechRec.stop(); } catch { /* noop */ }
      this.activeSpeechRec = null;
    }
  }

  async handleRecordButton() {
    if (this.isInterpreting) return;

    if (this.smartSpeakerActive) {
      this.stopSmartSpeaker("Grabación manual");
    }

    if (this.audioManager.isRecording) {
      this.stopBrowserSpeechCapture();
      await this.audioManager.stopRecording();
      return;
    }

    this.ensureRealModeIfReady();
    const provider = this.el.selectProvider?.value || "groq";
    const deviceId = this.el.selectMic?.value || "";
    const hasWebSpeech = Boolean(
      typeof window !== "undefined" && (window.SpeechRecognition || window.webkitSpeechRecognition)
    );
    const useBrowserSpeech = !this.aiServiceOnline && hasWebSpeech;

    this.controller.setWorkflowState("GRABANDO");
    this.log(
      useBrowserSpeech
        ? `Escuchando voz en navegador para «${VOICE_WAKE_NAME}» (máx. 8 s)...`
        : `Grabando voz (máx. 8 s · motor ${provider})...`,
      "info"
    );

    if (useBrowserSpeech) {
      this.startBrowserSpeechCapture();
    }

    try {
      const clip = await this.audioManager.startRecording({ deviceId });
      this.stopBrowserSpeechCapture();
      if (clip.cancelled) return;
      this.refreshMicrophones().catch(() => {});

      if (useBrowserSpeech) {
        await new Promise((r) => window.setTimeout(r, 260));
        const heard = String(this.lastSpeechTranscript || "").trim();
        if (!heard) {
          this.controller.handleAiError("No se escuchó voz clara. Intenta hablar más cerca o usa la caja Probar.");
          this.log("No se detectó texto hablado en el micrófono.", "warn");
          return;
        }
        if (this.el.inputPhrase) this.el.inputPhrase.value = heard;
        this.runLocalPhraseTest(heard);
        return;
      }

      await this.sendAudioToAi({
        blob: clip.blob,
        filename: `voz_${Date.now()}.${clip.extension}`,
        durationMs: clip.durationMs,
        provider,
        sizeKb: (clip.sizeBytes / 1024).toFixed(1),
        mime: clip.mimeType,
      });
    } catch (err) {
      this.stopBrowserSpeechCapture();
      this.controller.handleAiError(err.message || "Error de captura de voz");
      this.log(`Error de micrófono/voz: ${err.message}`, "error");
    }
  }

  async handleUploadedAudio(file) {
    if (this.isInterpreting) return;
    if (file.size > VOICE_LIMITS.MAX_AUDIO_BYTES) {
      this.log("El archivo excede el límite máximo de 2 MB.", "error");
      return;
    }
    const provider = this.el.selectProvider?.value || "groq";
    const ext = extensionFromMime(file.type || "audio/webm");
    await this.sendAudioToAi({
      blob: file,
      filename: file.name || `clip.${ext}`,
      durationMs: 2500,
      provider,
      sizeKb: (file.size / 1024).toFixed(1),
      mime: file.type || "audio/webm",
    });
  }

  isWakeWordRequired() {
    return this.el.chkWakeWord ? Boolean(this.el.chkWakeWord.checked) : true;
  }

  isAutoSendEnabled() {
    return this.el.chkAutoSend ? Boolean(this.el.chkAutoSend.checked) : true;
  }

  async sendAudioToAi({ blob, filename, durationMs, provider, sizeKb, mime }) {
    const token = this.getEffectiveToken();
    if (!token) {
      this.controller.handleAiError("Se requiere sesión activa para consultar el servicio de Voz IA.");
      this.log("Inicia sesión en EXCAVADORA IOT antes de enviar audio al servicio IA.", "error");
      return;
    }

    this.isInterpreting = true;
    this.controller.setWorkflowState("INTERPRETANDO");
    if (this.el.btnRecord) this.el.btnRecord.disabled = true;
    if (this.el.lblRecState) this.el.lblRecState.textContent = "Interpretando con IA...";
    this.log(`Audio listo (${(durationMs / 1000).toFixed(1)} s · ${sizeKb} KB · ${mime}). Enviando a IA...`, "info");

    try {
      const proposal = await this.aiClient.interpretAudio({
        audioBlob: blob,
        filename,
        durationMs,
        provider,
        authToken: token,
        catalog: OFFICIAL_CATALOG,
      });

      if (this.el.badgeLatency) {
        this.el.badgeLatency.textContent = `Latencia: ${proposal.roundtrip_ms || proposal.latencia_ms || 0} ms`;
      }

      if (this.isWakeWordRequired() && proposal.valido && !hasWakeWord(proposal.transcripcion)) {
        const rejected = {
          ...proposal,
          valido: false,
          codigo: null,
          duracion_ms: null,
          id_comando: null,
          motivo: `Falta decir el nombre de la IA («${VOICE_WAKE_NAME}, ...») antes de la orden.`,
          strictJson: {
            valido: false,
            transcripcion: proposal.transcripcion,
            codigo: null,
            duracion_ms: null,
          },
        };
        this.renderProposalArtifact(rejected);
        this.controller.propose(rejected);
        this.log(`[${VOICE_WAKE_NAME}] Orden ignorada: di primero «${VOICE_WAKE_NAME}, ...».`, "warn", proposal.roundtrip_ms);
        return;
      }

      this.renderProposalArtifact(proposal);
      if (proposal.valido) {
        const pending = this.controller.propose(proposal);
        if (pending && this.isAutoSendEnabled()) {
          this.ensureRealModeIfReady();
          const friendly = pending.codigo.replace(/_/g, " ").toLowerCase();
          this.speakMiniReply(`Entendido, ${friendly}.`);
          await this.handleConfirmProposal();
        }
      } else {
        this.controller.propose(proposal);
        this.log(`[IA ${provider.toUpperCase()}] Rechazada: ${proposal.motivo}`, "warn", proposal.roundtrip_ms);
      }
    } catch (err) {
      const isQuota = err?.status === 429;
      const msg = isQuota
        ? `Cuota gratuita agotada (HTTP 429): ${err.message}`
        : err?.message || "Error consultando servicio de Voz IA";
      this.controller.handleAiError(msg);
      this.log(msg, "error", err?.latencyMs ?? null);
    } finally {
      this.isInterpreting = false;
      if (this.el.btnRecord && this.audioManager.capabilities.supported) {
        this.el.btnRecord.disabled = false;
      }
      if (this.el.lblRecState && !this.audioManager.isRecording) {
        this.el.lblRecState.textContent = "Micrófono listo";
      }
    }
  }

  async runLocalPhraseTest(rawPhrase) {
    const phrase = String(rawPhrase || "").trim();
    if (!phrase) {
      this.log(`Escribe una frase como «${VOICE_WAKE_NAME}, sube el brazo» o toca un comando.`, "warn");
      return;
    }
    const proposal = interpretPhraseLocally(phrase, OFFICIAL_CATALOG, {
      requireWakeWord: this.isWakeWordRequired(),
    });
    if (this.el.badgeLatency) {
      this.el.badgeLatency.textContent = `Latencia: ${proposal.latencia_ms} ms (local)`;
    }
    this.ensureRealModeIfReady();
    this.renderProposalArtifact(proposal);
    const pending = this.controller.propose(proposal);

    if (pending && this.isAutoSendEnabled()) {
      const st = this.controller.getState();
      if (st.mode === "REAL" && !st.armed) {
        try {
          this.syncSessionStatus();
          this.controller.setArmed(true);
        } catch {
          return;
        }
      }
      const friendly = pending.codigo.replace(/_/g, " ").toLowerCase();
      this.speakMiniReply(`Entendido, ${friendly}.`);
      await this.handleConfirmProposal();
    }
  }

  async handleConfirmProposal() {
    try {
      const st = this.controller.getState();
      // En modo SIMULACIÓN LOCAL (0 tráfico a AWS), habilitar automáticamente al confirmar una propuesta
      // para que el usuario pueda probar voz/frases y ver moverse el Gemelo 3D sin trabas.
      // En modo ENVÍO REAL sigue exigiendo armar explícitamente con "Habilitar envío".
      if (st.mode === "LOCAL" && !st.armed) {
        this.controller.setArmed(true);
      }
      const res = await this.controller.confirmProposal();
      if (res && res.accepted && res.codigo) {
        this._lastMirroredVoiceCmd = res.codigo;
        this._lastMirroredHttpAt = res.timestamp || Date.now();
        // En modo REAL, app.js executeVoiceCommand() ya espejea con httpStatus/latencia (evita doble toggle en LUZ_LED)
        if (res.simulated) {
          this.onLocalMirror?.({
            source: "voz",
            codigo: res.codigo,
            durationMs: res.codigo === "DETENER" ? 0 : (res.duracion_ms || 1500),
            origen: "VOZ-LOCAL",
            isLocal: true,
          });
        }
      }
    } catch (err) {
      this.log(err.message || "No se pudo confirmar la propuesta.", "error");
    }
  }

  async handlePriorityStop(reason) {
    if (this.smartSpeakerActive) {
      this.stopSmartSpeaker("Grabación manual");
    }

    if (this.audioManager.isRecording) {
      this.audioManager.cancelRecording();
    }
    const res = await this.controller.triggerEmergencyStop(reason);
    this._lastMirroredVoiceCmd = "DETENER";
    this.onLocalMirror?.({
      source: "voz",
      codigo: "DETENER",
      durationMs: 0,
      origen: "PRIORIDAD-DETENER",
      isLocal: Boolean(res?.simulated ?? true),
    });
  }

  renderRecordingToggle(recording, mimeType) {
    if (this.el.btnRecord) {
      this.el.btnRecord.classList.toggle("is-recording", recording);
      this.el.btnRecord.textContent = recording ? "Finalizar y analizar (M)" : "Grabar voz (M)";
    }
    if (this.el.btnCancelRec) {
      this.el.btnCancelRec.disabled = !recording;
    }
    if (this.el.lblRecState) {
      this.el.lblRecState.textContent = recording
        ? `Grabando (${mimeType || "audio"})...`
        : "Micrófono listo";
    }
    if (!recording) {
      if (this.el.lblRms) this.el.lblRms.textContent = "RMS 0.000";
      if (this.el.lblTimer) this.el.lblTimer.textContent = "0.0 s / 8.0 s";
      if (this.el.recProgress) this.el.recProgress.style.width = "0%";
    }
  }

  renderRecordingProgress(elapsedMs, maxDurationMs, rms) {
    if (this.el.lblRms) this.el.lblRms.textContent = `RMS ${rms.toFixed(3)}`;
    if (this.el.lblTimer) {
      this.el.lblTimer.textContent = `${(elapsedMs / 1000).toFixed(1)} s / ${(maxDurationMs / 1000).toFixed(1)} s`;
    }
    if (this.el.recProgress) {
      const pct = Math.min(100, Math.round((elapsedMs / maxDurationMs) * 100));
      this.el.recProgress.style.width = `${pct}%`;
    }
  }

  renderProposalArtifact(proposal) {
    if (this.el.lblTranscript) {
      this.el.lblTranscript.textContent = proposal.transcripcion
        ? `«${proposal.transcripcion}»`
        : "Sin transcripción detectada.";
    }
    if (this.el.preJson) {
      this.el.preJson.textContent = JSON.stringify(proposal.strictJson, null, 2);
    }
    if (this.el.lblPropReason) {
      this.el.lblPropReason.textContent = proposal.motivo || "";
    }
    if (!proposal.valido) {
      setBadge(this.el.badgeProposal, "err", "Rechazada");
      if (this.el.lblPropCode) this.el.lblPropCode.textContent = "—";
      if (this.el.lblPropDur) this.el.lblPropDur.textContent = "—";
      if (this.el.lblPropExp) this.el.lblPropExp.textContent = "—";
    }
  }

  renderControllerState(state) {
    // 1. Badges modo y estado FSM
    setBadge(
      this.el.badgeMode,
      state.mode === "REAL" ? "ok" : "purple",
      state.mode === "REAL" ? "MODO: ENVÍO REAL" : "MODO: SIMULACIÓN"
    );

    const stateTone =
      state.workflowState === "CONFIRMADO" ? "ok"
      : state.workflowState === "PROPUESTA" || state.workflowState === "INTERPRETANDO" ? "sky"
      : state.workflowState === "GRABANDO" ? "purple"
      : state.workflowState === "ERROR" ? "err"
      : state.armed ? "ok" : "warn";
    setBadge(this.el.badgeState, stateTone, `ESTADO: ${state.workflowState}`);

    // 2. Stepper 6 estados
    for (const [key, node] of Object.entries(this.el.fsmNodes)) {
      if (!node) continue;
      node.classList.toggle("is-current", state.workflowState === key);
      node.classList.toggle("is-error", key === "ERROR" && state.workflowState === "ERROR");
    }

    // 3. Botones de modo y armado
    if (this.el.btnModeLocal) {
      this.el.btnModeLocal.classList.toggle("active", state.mode === "LOCAL");
      this.el.btnModeLocal.setAttribute("aria-pressed", String(state.mode === "LOCAL"));
    }
    if (this.el.btnModeReal) {
      this.el.btnModeReal.classList.toggle("active", state.mode === "REAL");
      this.el.btnModeReal.setAttribute("aria-pressed", String(state.mode === "REAL"));
      this.el.btnModeReal.disabled = !state.canArmReal && state.mode !== "REAL";
    }
    if (this.el.btnArm) {
      this.el.btnArm.classList.toggle("is-armed", state.armed);
      this.el.btnArm.textContent = state.armed ? "Desarmar envío" : "Habilitar envío";
      this.el.btnArm.setAttribute("aria-pressed", String(state.armed));
    }

    // 4. Comando activo y resaltado del catálogo
    const activeEntry = OFFICIAL_CATALOG.find((c) => c.nombre === state.activeCommand);
    if (this.el.activeCmdBadge) {
      this.el.activeCmdBadge.textContent = activeEntry ? activeEntry.etiqueta : "13 · DETENER";
    }
    for (const [code, tile] of this.catalogTileMap.entries()) {
      tile.classList.toggle("is-proposed", state.pendingProposal?.codigo === code);
      tile.classList.toggle("is-active", state.activeCommand === code && code !== "DETENER");
    }

    // 5. Propuesta vigente y botón Confirmar
    const prop = state.pendingProposal;
    if (prop) {
      setBadge(this.el.badgeProposal, "ok", "Pendiente de confirmar");
      if (this.el.lblPropCode) this.el.lblPropCode.textContent = prop.etiqueta;
      if (this.el.lblPropDur) {
        this.el.lblPropDur.textContent = prop.duracion_ms > 0 ? `${prop.duracion_ms} ms` : "Inmediato";
      }
      this.updateCountdownText(prop.expiresAt);
      this.startCountdown(prop.expiresAt);
    } else {
      this.stopCountdown();
      if (this.el.badgeProposal && this.el.badgeProposal.textContent === "Pendiente de confirmar") {
        setBadge(this.el.badgeProposal, "purple", "Sin propuesta");
      }
      if (this.el.lblPropExp) this.el.lblPropExp.textContent = "—";
    }

    if (this.el.btnConfirm) {
      const canConfirmInLocal = state.mode === "LOCAL" && Boolean(prop) && !state.inFlight;
      const canConfirmInReal = state.mode === "REAL" && Boolean(prop) && state.armed && !state.inFlight;
      this.el.btnConfirm.disabled = !(canConfirmInLocal || canConfirmInReal);
      this.el.btnConfirm.title = !prop
        ? "Primero graba o prueba una instrucción"
        : state.mode === "REAL" && !state.armed
          ? "En ENVÍO REAL pulsa «Habilitar envío» antes de confirmar"
          : "Confirmar y ejecutar en el Gemelo 3D / excavadora";
    }
    if (this.el.btnDiscard) {
      this.el.btnDiscard.disabled = !prop;
    }

    // Sincronizar automáticamente el retorno a DETENER en el Gemelo 3D cuando termina la duración acotada en Voz IA
    if (state.activeCommand === "DETENER" && this._lastMirroredVoiceCmd !== "DETENER") {
      this._lastMirroredVoiceCmd = "DETENER";
      this.onLocalMirror?.({
        source: "voz",
        codigo: "DETENER",
        durationMs: 0,
        origen: state.mode === "LOCAL" ? "VOZ-LOCAL-FIN" : "VOZ-IA-FIN",
        isLocal: state.mode === "LOCAL",
      });
    }

    // 6. Última aceptación HTTP
    const http = state.lastHttpResult;
    if (http) {
      const label = http.simulated
        ? `LOCAL · ${http.codigo}`
        : http.accepted
          ? `HTTP ${http.status} · ${http.codigo}`
          : `ERROR HTTP ${http.status || 0}`;
      setBadge(this.el.badgeHttp, http.accepted ? (http.simulated ? "purple" : "ok") : "err", label);
      if (this.el.lblHttpDetail) this.el.lblHttpDetail.textContent = http.detail || "";
    }
  }

  startCountdown(expiresAt) {
    this.stopCountdown();
    this.countdownTimer = window.setInterval(() => {
      this.updateCountdownText(expiresAt);
    }, 250);
  }

  stopCountdown() {
    if (this.countdownTimer !== null) {
      window.clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
  }

  updateCountdownText(expiresAt) {
    if (!this.el.lblPropExp) return;
    const remSec = Math.max(0, (expiresAt - Date.now()) / 1000);
    this.el.lblPropExp.textContent = `${remSec.toFixed(1)} s`;
  }

  log(message, level = "info", latencyMs = null, timestamp = new Date()) {
    if (!this.el.logList) return;
    const row = document.createElement("div");
    row.className = "cv-int-log-row";

    const timeSpan = document.createElement("span");
    timeSpan.className = "cv-int-log-time";
    timeSpan.textContent = `[${formatTime(timestamp)}]`;

    const msgSpan = document.createElement("span");
    const colorClass =
      level === "success" ? "cv-log-success"
      : level === "warn" ? "cv-log-warn"
      : level === "error" || level === "danger" ? "cv-log-error"
      : "";
    if (colorClass) msgSpan.className = colorClass;

    const latSuffix =
      latencyMs !== null && latencyMs !== undefined && Number.isFinite(Number(latencyMs))
        ? ` [${Math.round(Number(latencyMs))} ms]`
        : "";
    msgSpan.textContent = `${latSuffix ? `${latSuffix.trim()} ` : ""}${message}`;

    row.append(timeSpan, msgSpan);
    this.el.logList.prepend(row);

    while (this.el.logList.children.length > VOICE_LIMITS.MAX_CONSOLE_LOGS) {
      this.el.logList.removeChild(this.el.logList.lastChild);
    }
  }
}
