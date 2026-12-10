/**
 * @file cv-integration.js
 * Adaptador modular de Visión por Computadora integrado dentro de EXCAVADORA IOT (frontend_control).
 *
 * REUTILIZA SIN DUPLICAR:
 * - Motor geométrico puro (`gesture-engine.js`) con filtro anti-movimientos ajenos + Guía Coach en vivo.
 * - Máquina de estados segura (`command-controller.js`) con Hold-Time 450 ms, STOP puño 150 ms y retención de estado.
 * - Red existente de EXCAVADORA IOT (`dispatchFromCv`, `api`, `wsClient`, RBAC y `Monitoreo`).
 */

import { GESTURE_DEFAULTS, SAFETY_DEFAULTS } from "./config.js?v=10.3";
import { CameraManager } from "./camera.js?v=10.3";
import { HandTracker } from "./hand-tracker.js?v=10.3";
import { GestureEngine, GESTURE_COACH_GUIDE, getCoachFeedback } from "./gesture-engine.js?v=10.3";
import { CommandController } from "./command-controller.js?v=10.3";

function formatClock(date = new Date()) {
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

export class ExcavatorCvController {
  /**
   * @param {object} deps
   * @param {function(object): Promise<object>} deps.onSendCommand Enlace a PlatformApp.executeCvCommand
   */
  constructor({ onSendCommand, onLocalMirror = null }) {
    this.onSendCommand = onSendCommand;
    this.onLocalMirror = typeof onLocalMirror === "function" ? onLocalMirror : null;
    this._lastMirroredCmd = null;
    this._lastCvMirrorKeepAliveTs = 0;
    this._cvPreviewCandidate = null;
    this._cvPreviewSinceMs = 0;
    this._cvPreviewActive = "DETENER";
    this.el = {
      video: document.getElementById("cv-int-video"),
      canvas: document.getElementById("cv-int-canvas"),
      placeholder: document.getElementById("cv-int-placeholder"),
      lblCameraState: document.getElementById("cv-int-camera-state"),
      lblMpState: document.getElementById("cv-int-mp-state"),
      lblFps: document.getElementById("cv-int-fps"),
      btnStart: document.getElementById("cv-int-btn-start"),
      btnStopCam: document.getElementById("cv-int-btn-stopcam"),
      btnCalibrate: document.getElementById("cv-int-btn-calibrate"),
      btnResetCal: document.getElementById("cv-int-btn-resetcal"),
      btnModeLocal: document.getElementById("cv-int-mode-local"),
      btnModeReal: document.getElementById("cv-int-mode-real"),
      btnArm: document.getElementById("cv-int-btn-arm"),
      btnPriorityStop: document.getElementById("cv-int-btn-stop"),
      badgeState: document.getElementById("cv-int-badge-state"),
      badgeMode: document.getElementById("cv-int-badge-mode"),
      lblCalStatus: document.getElementById("cv-int-cal-status"),
      coachBox: document.getElementById("cv-int-coach-box"),
      lblCoachTitle: document.getElementById("cv-int-coach-title"),
      lblCoachHint: document.getElementById("cv-int-coach-hint"),
      btnCoachClear: document.getElementById("cv-int-coach-clear"),
      latchBanner: document.getElementById("cv-int-latch-banner"),
      lblLatchStatus: document.getElementById("cv-int-latch-status"),
      lblConfirmStatus: document.getElementById("cv-int-confirm-status"),
      barConfirm: document.getElementById("cv-int-confirm-bar"),
      coachGrid: document.getElementById("cv-int-coach-grid"),
      rangeStable: document.getElementById("cv-int-range-stable"),
      valStable: document.getElementById("cv-int-val-stable"),
      rangeLoss: document.getElementById("cv-int-range-loss"),
      valLoss: document.getElementById("cv-int-val-loss"),
      chkLatch: document.getElementById("cv-int-chk-latch"),
      chkStrictFilter: document.getElementById("cv-int-chk-strict"),
      logList: document.getElementById("cv-int-log-list"),
      btnClearLog: document.getElementById("cv-int-btn-clearlog"),
    };

    this.camera = new CameraManager(this.el.video);
    this.tracker = new HandTracker({
      canvasElement: this.el.canvas,
      mirroredDisplay: GESTURE_DEFAULTS.mirroredInput,
      maxFps: SAFETY_DEFAULTS.MAX_INFERENCE_FPS,
    });
    this.gestureEngine = new GestureEngine({
      mirroredInput: GESTURE_DEFAULTS.mirroredInput,
    });

    this.controller = new CommandController({
      sendRemoteCommand: async (cmd) => {
        if (typeof this.onSendCommand !== "function") {
          throw new Error("Adaptador de excavadora no disponible.");
        }
        return this.onSendCommand(cmd);
      },
      onStateChange: (snap) => this.renderState(snap),
      onLog: (level, msg) => this.log(level, msg),
    });

    this.rafId = null;
    this.lastRawHands = [];
    this.lastEvalResult = null;
    this.practiceTarget = null;
    this.fpsSamples = [];
    this.lastFpsUiUpdate = 0;
    this.coachTiles = new Map();
    this.isViewVisible = false;
  }

  init() {
    if (!this.el.video || !this.el.canvas) return;
    this.buildCoachGrid();
    this.bindEvents();
    this.renderState(this.controller.getSnapshot());
    this.refreshCoach(null, this.controller.getSnapshot());
    this.setCameraUi(false, "Cámara cerrada");
    this.log("info", "Módulo Visión CV integrado en EXCAVADORA IOT (inicia en Práctica Local y DESARMADO).");
  }

  setViewActive(active) {
    this.isViewVisible = Boolean(active);
    if (!this.isViewVisible) {
      this.deactivateSafely("Cambio de pestaña en EXCAVADORA IOT");
    }
  }

  setChannelHealth({ apiAvailable, wsAvailable }) {
    this.controller.setChannelHealth({ apiAvailable, wsAvailable });
  }

  deactivateSafely(reason = "Salida de Visión CV") {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this._cvPreviewCandidate = null;
    this._cvPreviewSinceMs = 0;
    if (this._cvPreviewActive !== "DETENER") {
      this._cvPreviewActive = "DETENER";
      this.onLocalMirror?.({ source: "cv", codigo: "DETENER", durationMs: 0, origen: "CV-STOP", isLocal: true });
    }
    const wasRunning = this.camera.isRunning();
    const hadActive = this.controller.armed || (this.controller.ultimoComandoEnviado && this.controller.ultimoComandoEnviado !== "DETENER");
    if (wasRunning) {
      this.camera.stop();
      this.tracker.clearCanvas();
      this.lastRawHands = [];
      this.setCameraUi(false, "Cámara cerrada (tracks liberados)");
      this.setFps(0);
    }
    if (hadActive) {
      this.controller.failSafeDisarm(reason, { tryRemoteStop: true });
    }
  }

  buildCoachGrid() {
    if (!this.el.coachGrid) return;
    while (this.el.coachGrid.firstChild) {
      this.el.coachGrid.removeChild(this.el.coachGrid.firstChild);
    }
    this.coachTiles.clear();

    for (const item of GESTURE_COACH_GUIDE) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cv-int-tile";
      btn.setAttribute("data-cv-cmd", item.command);

      const top = document.createElement("div");
      top.className = "cv-int-tile-top";

      const em = document.createElement("span");
      em.className = "cv-int-tile-emoji";
      em.textContent = item.emoji;

      const tag = document.createElement("span");
      tag.className = "cv-int-tile-code";
      const sideTag =
        item.hand === "LEFT" ? "IZQ" : item.hand === "RIGHT" ? "DER" : item.hand === "BOTH" ? "2 MANOS" : "STOP";
      tag.textContent = `${item.id} · ${sideTag}`;

      top.appendChild(em);
      top.appendChild(tag);

      const title = document.createElement("div");
      title.className = "cv-int-tile-name";
      title.textContent = item.shortName;

      const cue = document.createElement("div");
      cue.className = "cv-int-tile-cue";
      cue.textContent = item.cue;

      btn.appendChild(top);
      btn.appendChild(title);
      btn.appendChild(cue);

      btn.addEventListener("click", () => {
        this.practiceTarget = this.practiceTarget === item.command ? null : item.command;
        this.refreshCoach();
      });

      this.el.coachGrid.appendChild(btn);
      this.coachTiles.set(item.command, btn);
    }
  }

  bindEvents() {
    this.el.btnStart?.addEventListener("click", () => this.startCamera());
    this.el.btnStopCam?.addEventListener("click", () => this.deactivateSafely("Cierre manual de cámara"));
    this.el.btnCalibrate?.addEventListener("click", () => this.calibrate());
    this.el.btnResetCal?.addEventListener("click", () => {
      const cal = this.gestureEngine.resetCalibration();
      this.updateCalUi(cal);
      this.log("info", "Calibración restablecida.");
    });

    this.el.btnModeLocal?.addEventListener("click", () => this.controller.setMode("LOCAL"));
    this.el.btnModeReal?.addEventListener("click", () => {
      const res = this.controller.setMode("REMOTE");
      if (res?.ok && !this.controller.armed) {
        this.controller.setArmed(true);
      }
    });
    this.el.btnArm?.addEventListener("click", () => this.controller.setArmed(!this.controller.armed));
    this.el.btnPriorityStop?.addEventListener("click", () => {
      this._cvPreviewCandidate = null;
      this._cvPreviewActive = "DETENER";
      this.onLocalMirror?.({ source: "cv", codigo: "DETENER", durationMs: 0, origen: "PRIORIDAD-DETENER", isLocal: true });
      this.controller.requestPriorityStop("Botón DETENER prioritario (Visión CV)");
      this.refreshCoach();
    });

    this.el.btnCoachClear?.addEventListener("click", () => {
      this.practiceTarget = null;
      this.refreshCoach();
    });

    this.el.rangeStable?.addEventListener("input", (e) => {
      const val = Number(e.target.value);
      if (this.el.valStable) this.el.valStable.textContent = `${val} ms`;
      this.controller.setTimings({ stableConfirmMs: val });
    });

    this.el.rangeLoss?.addEventListener("input", (e) => {
      const val = Number(e.target.value);
      if (this.el.valLoss) this.el.valLoss.textContent = `${val} ms`;
      this.controller.setTimings({ lossTimeoutMs: val });
    });

    this.el.chkLatch?.addEventListener("change", (e) => {
      this.controller.setLatchMode(Boolean(e.target.checked));
    });

    this.el.chkStrictFilter?.addEventListener("change", (e) => {
      const strict = Boolean(e.target.checked);
      this.gestureEngine.updateThresholds({
        minPalmSize: strict ? 0.145 : 0.1,
        edgeMargin: strict ? 0.07 : 0.03,
        minHandednessScore: strict ? 0.82 : 0.65,
      });
      this.controller.maxPalmVelocityPerSec = strict ? 0.32 : 0.8;
      this.log(
        "info",
        strict
          ? "Filtro CERO sensibilidad activado (exige mano cerca, quieta y dedos bien definidos)."
          : "Filtro de sensibilidad en nivel normal."
      );
    });

    this.el.btnClearLog?.addEventListener("click", () => {
      if (!this.el.logList) return;
      while (this.el.logList.firstChild) {
        this.el.logList.removeChild(this.el.logList.firstChild);
      }
    });

    window.addEventListener("keydown", (e) => {
      if (!this.isViewVisible) return;
      const tag = String(e.target?.tagName || "").toUpperCase();
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space" || e.code === "Escape") {
        e.preventDefault();
        this.controller.requestPriorityStop(`Atajo ${e.code} (Visión CV)`);
      } else if ((e.key === "c" || e.key === "C") && this.camera.isRunning()) {
        this.calibrate();
      }
    });

    document.addEventListener("visibilitychange", () => {
      if (document.hidden && (this.camera.isRunning() || this.controller.armed)) {
        this.deactivateSafely("Pestaña oculta");
      }
    });

    window.addEventListener("pagehide", () => {
      this.deactivateSafely("Cierre de página");
      this.tracker.close();
    });
  }

  async startCamera() {
    if (this.camera.isRunning()) return;
    if (this.el.btnStart) this.el.btnStart.disabled = true;

    try {
      this.log("info", "Solicitando acceso a cámara local (solo en tu navegador)...");
      const dims = await this.camera.start();
      this.tracker.syncCanvasSize(this.el.video);
      this.setCameraUi(true, `Cámara activa (${dims.width}×${dims.height})`);

      await this.tracker.init((txt) => {
        if (this.el.lblMpState) this.el.lblMpState.textContent = txt;
      });
      this.log("success", `MediaPipe listo (${this.tracker.delegateUsed}).`);
      this.startLoop();
    } catch (err) {
      this.camera.stop();
      this.setCameraUi(false, "Error de cámara/CV");
      this.log("error", err?.message || "No se pudo iniciar la cámara.");
    }
  }

  startLoop() {
    if (this.rafId !== null) window.cancelAnimationFrame(this.rafId);

    const tick = (nowMs) => {
      if (!this.camera.isRunning()) {
        this.rafId = null;
        return;
      }
      if (this.camera.hasNewFrame()) {
        this.tracker.syncCanvasSize(this.el.video);
        try {
          const det = this.tracker.detect(this.el.video, nowMs);
          if (det) {
            this.lastRawHands = det.hands;
            const evalResult = this.gestureEngine.evaluate(det.hands);
            this.lastEvalResult = evalResult;
            this.controller.processFrame(evalResult, nowMs);
            const snap = this.controller.getSnapshot();
            this.tracker.renderOverlay(
              evalResult,
              this.gestureEngine.getCalibration(),
              this.gestureEngine.getThresholds(),
              snap
            );
            this.renderLatchAndProgress(snap);
            this.syncTwinFromCv(snap, nowMs, evalResult);
            this.refreshCoach(evalResult, snap);

            this.fpsSamples.push(nowMs);
            while (this.fpsSamples.length > 0 && nowMs - this.fpsSamples[0] > 1000) {
              this.fpsSamples.shift();
            }
            if (nowMs - this.lastFpsUiUpdate >= 350) {
              this.lastFpsUiUpdate = nowMs;
              this.setFps(this.fpsSamples.length);
            }
          }
        } catch (err) {
          this.log("error", `Error CV: ${err?.message || err}`);
          this.deactivateSafely("Error de inferencia CV");
          return;
        }
      }
      this.rafId = window.requestAnimationFrame(tick);
    };

    this.rafId = window.requestAnimationFrame(tick);
  }

  calibrate() {
    const res = this.gestureEngine.calibrateFromHands(this.lastRawHands);
    if (!res.ok) {
      this.log("warn", res.reason);
      return;
    }
    this.updateCalUi(res.calibration);
    this.log("success", `Centro calibrado (mano ${res.sourceHand}). Ahora mueve tu mano arriba/abajo o inclínala.`);
  }

  updateCalUi(cal) {
    if (!this.el.lblCalStatus) return;
    this.el.lblCalStatus.textContent = cal?.calibrated
      ? `Calibrado (${cal.neutralAngleDeg.toFixed(0)}°)`
      : "Sin calibrar (pulsa C con mano izq. neutra)";
  }

  setCameraUi(running, label) {
    if (this.el.btnStart) this.el.btnStart.disabled = running;
    if (this.el.btnStopCam) this.el.btnStopCam.disabled = !running;
    if (this.el.btnCalibrate) this.el.btnCalibrate.disabled = !running;
    if (this.el.placeholder) this.el.placeholder.classList.toggle("d-none", running);
    if (this.el.lblCameraState) this.el.lblCameraState.textContent = label;
  }

  setFps(fps) {
    if (this.el.lblFps) this.el.lblFps.textContent = `${Number(fps).toFixed(1)} FPS`;
  }

  renderState(snap) {
    if (!snap) return;
    const isReal = snap.mode === "REMOTE";
    if (this.el.btnModeLocal) this.el.btnModeLocal.classList.toggle("active", !isReal);
    if (this.el.btnModeReal) {
      this.el.btnModeReal.classList.toggle("active", isReal);
      this.el.btnModeReal.disabled = !snap.canArmRemote;
    }
    if (this.el.btnArm) {
      this.el.btnArm.disabled = isReal && !snap.canArmRemote && !snap.armed;
      this.el.btnArm.textContent = snap.armed ? "Deshabilitar envío" : "Habilitar envío";
      this.el.btnArm.className = snap.armed
        ? "btn btn-sm btn-warning fw-bold rounded-pill"
        : "btn btn-sm btn-success fw-bold rounded-pill";
    }
    if (this.el.badgeState) {
      this.el.badgeState.textContent = `ESTADO: ${snap.systemState}`;
    }
    if (this.el.badgeMode) {
      this.el.badgeMode.textContent = isReal ? "MODO: EXCAVADORA REAL" : "MODO: PRÁCTICA LOCAL";
      this.el.badgeMode.className = isReal
        ? "badge bg-danger rounded-pill"
        : "badge bg-info text-dark rounded-pill";
    }
    this.renderLatchAndProgress(snap);
    this.syncTwinFromCv(snap, performance.now());
  }

  syncTwinFromCv(snap, nowTs = performance.now(), evalResult = null) {
    const curCmd = snap?.ultimoComandoEnviado || null;
    const isLocalCv = snap?.mode !== "REMOTE";
    const isContinuous = (c) =>
      c === "ADELANTE" ||
      c === "ATRAS" ||
      c === "GIRAR_IZQUIERDA" ||
      c === "GIRAR_DERECHA" ||
      c === "MOVER_IZQUIERDA" ||
      c === "MOVER_DERECHA" ||
      c === "SUBIR_BRAZO" ||
      c === "BAJAR_BRAZO";

    if (snap?.armed) {
      this._cvPreviewActive = "DETENER";
      this._cvPreviewCandidate = null;
      if (curCmd && curCmd !== this._lastMirroredCmd) {
        this._lastMirroredCmd = curCmd;
        this._lastCvMirrorKeepAliveTs = nowTs;
        // En REMOTE, app.js executeCvCommand() ya espejea el primer disparo (evita doble toggle en LUZ_LED)
        if (isLocalCv) {
          this.onLocalMirror?.({
            source: "cv",
            codigo: curCmd,
            durationMs: curCmd === "DETENER" ? 0 : 1200,
            origen: "CV-LOCAL",
            isLocal: true,
          });
        }
      } else if (isContinuous(curCmd) && nowTs - this._lastCvMirrorKeepAliveTs >= 450) {
        this._lastCvMirrorKeepAliveTs = nowTs;
        this.onLocalMirror?.({
          source: "cv",
          codigo: curCmd,
          durationMs: 900,
          origen: isLocalCv ? "CV-LOCAL" : "CV-GESTOS",
          isLocal: isLocalCv,
          isKeepAlive: true,
        });
      }
      return;
    }

    // En PRÁCTICA LOCAL (0 tráfico a AWS), previsualizar en vivo en el Gemelo 3D al sostener un gesto
    if (isLocalCv && evalResult) {
      const detCmd = evalResult.command || null;
      if (!detCmd || detCmd === "DETENER") {
        this._cvPreviewCandidate = null;
        this._cvPreviewSinceMs = 0;
        if (this._cvPreviewActive !== "DETENER") {
          this._cvPreviewActive = "DETENER";
          this.onLocalMirror?.({ source: "cv", codigo: "DETENER", durationMs: 0, origen: "CV-LOCAL", isLocal: true });
        }
      } else {
        if (this._cvPreviewCandidate !== detCmd) {
          this._cvPreviewCandidate = detCmd;
          this._cvPreviewSinceMs = nowTs;
        }
        const needMs = Number(snap?.stableConfirmMs || 800);
        if (nowTs - this._cvPreviewSinceMs >= needMs) {
          const isNew = this._cvPreviewActive !== detCmd;
          if (isNew || (isContinuous(detCmd) && nowTs - this._lastCvMirrorKeepAliveTs >= 450)) {
            this._cvPreviewActive = detCmd;
            this._lastCvMirrorKeepAliveTs = nowTs;
            this.onLocalMirror?.({
              source: "cv",
              codigo: detCmd,
              durationMs: isContinuous(detCmd) ? 900 : 800,
              origen: "CV-LOCAL",
              isLocal: true,
              isKeepAlive: !isNew,
            });
          }
        }
      }
    }
  }

  renderLatchAndProgress(snap) {
    const prog = snap?.confirmProgress || { active: false, percent: 0 };
    const latched = snap?.ultimoComandoEnviado;

    if (this.el.latchBanner) {
      this.el.latchBanner.classList.toggle("is-active", Boolean(latched && latched !== "DETENER"));
      this.el.latchBanner.classList.toggle("is-stopped", latched === "DETENER");
    }

    if (this.el.lblLatchStatus) {
      if (latched && latched !== "DETENER") {
        this.el.lblLatchStatus.textContent = snap.latchMode
          ? `COMANDO ACTIVO (RETENIDO): ${latched}`
          : `🚗 MOVIENDO MIENTRAS SOSTIENES: ${latched}`;
      } else if (latched === "DETENER") {
        this.el.lblLatchStatus.textContent = "DETENIDO (Bajar mano o puño = STOP seguro)";
      } else {
        this.el.lblLatchStatus.textContent = `EN ESPERA · Sostén una seña ${snap.stableConfirmMs} ms para mover`;
      }
    }

    if (this.el.lblConfirmStatus) {
      if (prog.active && prog.command) {
        this.el.lblConfirmStatus.textContent = prog.isStop
          ? `Frenando... (${prog.percent}%)`
          : `Confirmando ${prog.command}... (${prog.percent}%)`;
      } else if (latched && latched !== "DETENER") {
        this.el.lblConfirmStatus.textContent = snap.latchMode ? `Retenido: ${latched}` : `Moviendo: ${latched}`;
      } else if (latched === "DETENER") {
        this.el.lblConfirmStatus.textContent = "Detenido";
      } else {
        this.el.lblConfirmStatus.textContent = "En espera";
      }
    }

    if (this.el.barConfirm) {
      const pct = prog.active ? prog.percent : latched ? 100 : 0;
      this.el.barConfirm.style.width = `${pct}%`;
    }
  }

  refreshCoach(evalResult = this.lastEvalResult, snap = this.controller.getSnapshot()) {
    const fb = getCoachFeedback(
      evalResult,
      this.practiceTarget,
      this.gestureEngine.getThresholds(),
      snap
    );
    if (this.el.coachBox) {
      this.el.coachBox.className = `cv-int-coach cv-coach-${fb.tone || "neutral"} mb-2`;
    }
    if (this.el.lblCoachTitle) this.el.lblCoachTitle.textContent = fb.title;
    if (this.el.lblCoachHint) this.el.lblCoachHint.textContent = fb.hint;
    if (this.el.btnCoachClear) {
      this.el.btnCoachClear.classList.toggle("d-none", !this.practiceTarget);
    }

    const detected = evalResult?.command || null;
    const confirming = snap?.confirmProgress?.active ? snap.confirmProgress.command : null;
    const latched = snap?.ultimoComandoEnviado || null;

    for (const [cmd, tile] of this.coachTiles.entries()) {
      tile.classList.toggle("is-target", cmd === this.practiceTarget);
      tile.classList.toggle("is-confirming", cmd === confirming);
      tile.classList.toggle("is-matched", cmd === latched || (cmd === detected && !confirming));
    }
  }

  log(level, msg) {
    if (!this.el.logList) return;
    const row = document.createElement("div");
    row.className = `cv-int-log-row cv-log-${level}`;

    const ts = document.createElement("span");
    ts.className = "cv-int-log-time";
    ts.textContent = `[${formatClock()}]`;

    const body = document.createElement("span");
    body.textContent = String(msg || "");

    row.appendChild(ts);
    row.appendChild(body);
    this.el.logList.prepend(row);
    while (this.el.logList.children.length > 60) {
      this.el.logList.removeChild(this.el.logList.lastChild);
    }
  }
}
