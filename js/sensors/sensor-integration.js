/**
 * @file sensor-integration.js
 * Adaptador modular y compacto de Electrónica Sensorial (Práctica 5.2) integrado en EXCAVADORA IOT.
 *
 * PRINCIPIOS SOLID & SEGURIDAD:
 * - Reutiliza sin duplicar lógica los motores puros (`sensor-manager.js`, `orientation-engine.js`,
 *   `shake-engine.js` y `command-controller.js`).
 * - CERO inyección de HTML crudo: todo texto remoto o dinámico usa `textContent` y `createElement`.
 * - Inicia DESARMADO y en MODO LOCAL; bloquea simulador de escritorio en modo ENVÍO REAL.
 * - Desarma, retira listeners y solicita DETENER al cambiar de pestaña, ocultar pantalla o cerrar sesión.
 */

import { SAFETY_DEFAULTS } from "./config.js?v=11.0";
import { SensorManager } from "./sensor-manager.js?v=11.0";
import { OrientationEngine, SENSOR_MOVEMENT_CARDS } from "./orientation-engine.js?v=11.0";
import { ShakeEngine } from "./shake-engine.js?v=11.0";
import { CommandController } from "./command-controller.js?v=11.0";

function formatClock(date = new Date()) {
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  const ms = String(date.getMilliseconds()).padStart(3, "0");
  return `${hh}:${mm}:${ss}.${ms}`;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export class ExcavatorSensorsController {
  /**
   * @param {object} deps
   * @param {function(object): Promise<object>} deps.onSendCommand Enlace a PlatformApp.executeSensorCommand
   */
  constructor({ onSendCommand, onLocalMirror = null }) {
    this.onSendCommand = onSendCommand;
    this.onLocalMirror = typeof onLocalMirror === "function" ? onLocalMirror : null;
    this._lastMirroredSeq = -1;
    this._lastKeepAliveMirrorTs = 0;
    this._previewCandidateCmd = null;
    this._previewCandidateSinceMs = 0;
    this._previewActiveCmd = "DETENER";
    this.maxLogs = SAFETY_DEFAULTS.MAX_CONSOLE_LOGS;
    this.isViewVisible = false;
    this.latestOrientationRaw = null;
    this.autoCalibratedHardware = false;
    this.hardwareStartTs = 0;
    this.desktopSimActive = false;
    this.desktopSimTimer = null;
    this.simState = { alpha: 0, beta: 0, gamma: 0 };
    this.moveCardMap = new Map();

    this.el = {
      lblSensorState: document.getElementById("sen-int-sensor-state"),
      lblAccelSource: document.getElementById("sen-int-accel-source"),
      badgeShakeState: document.getElementById("sen-int-shake-state"),

      phone3d: document.getElementById("sen-int-phone-3d"),
      phoneDot: document.getElementById("sen-int-phone-dot"),
      phoneCmd: document.getElementById("sen-int-phone-cmd"),
      lblWorldZ: document.getElementById("sen-int-world-z"),
      worldZNeedle: document.getElementById("sen-int-worldz-needle"),

      valAlphaRel: document.getElementById("sen-int-alpha-rel"),
      valAlphaRaw: document.getElementById("sen-int-alpha-raw"),
      valBetaRel: document.getElementById("sen-int-beta-rel"),
      valBetaRaw: document.getElementById("sen-int-beta-raw"),
      valGammaRel: document.getElementById("sen-int-gamma-rel"),
      valGammaRaw: document.getElementById("sen-int-gamma-raw"),
      valAx: document.getElementById("sen-int-ax"),
      valAy: document.getElementById("sen-int-ay"),
      valAz: document.getElementById("sen-int-az"),

      lblConfirmTitle: document.getElementById("sen-int-confirm-title"),
      lblConfirmPct: document.getElementById("sen-int-confirm-pct"),
      barConfirmFill: document.getElementById("sen-int-confirm-bar"),

      btnStart: document.getElementById("sen-int-btn-start"),
      btnStop: document.getElementById("sen-int-btn-stop"),
      btnCalibrate: document.getElementById("sen-int-btn-calibrate"),
      btnResetCal: document.getElementById("sen-int-btn-resetcal"),
      btnModeLocal: document.getElementById("sen-int-mode-local"),
      btnModeRemote: document.getElementById("sen-int-mode-remote"),
      lblCalStatus: document.getElementById("sen-int-cal-status"),

      btnHoldEnable: document.getElementById("sen-int-btn-hold"),
      lblHoldBtn: document.getElementById("sen-int-lbl-hold"),
      btnContinuousArm: document.getElementById("sen-int-btn-handsfree"),
      lblContinuousArm: document.getElementById("sen-int-lbl-handsfree"),
      btnPriorityStop: document.getElementById("sen-int-btn-stop-prio"),
      badgeSystemState: document.getElementById("sen-int-badge-state"),
      badgeModeState: document.getElementById("sen-int-badge-mode"),
      lblArmHint: document.getElementById("sen-int-arm-hint"),

      stageGesture: document.getElementById("sen-int-stage-gesture"),
      stageGestureDetail: document.getElementById("sen-int-stage-gesture-sub"),
      stageRequested: document.getElementById("sen-int-stage-req"),
      stageRequestedDetail: document.getElementById("sen-int-stage-req-sub"),
      stageHttp: document.getElementById("sen-int-stage-http"),
      stageHttpDetail: document.getElementById("sen-int-stage-http-sub"),
      stageWs: document.getElementById("sen-int-stage-ws"),
      stageWsDetail: document.getElementById("sen-int-stage-ws-sub"),

      movementGrid: document.getElementById("sen-int-move-grid"),
      mechButtons: document.querySelectorAll("[data-sen-mech-cmd]"),

      consoleList: document.getElementById("sen-int-log-list"),
      lblConsoleCount: document.getElementById("sen-int-log-count"),
      btnClearConsole: document.getElementById("sen-int-btn-clearlog"),

      rangeTrackDz: document.getElementById("sen-int-range-track-dz"),
      valTrackDz: document.getElementById("sen-int-val-track-dz"),
      rangeCabinDz: document.getElementById("sen-int-range-cabin-dz"),
      valCabinDz: document.getElementById("sen-int-val-cabin-dz"),
      rangeStableMs: document.getElementById("sen-int-range-stable-ms"),
      valStableMs: document.getElementById("sen-int-val-stable-ms"),
      rangeShakeMs2: document.getElementById("sen-int-range-shake-ms2"),
      valShakeMs2: document.getElementById("sen-int-val-shake-ms2"),
      rangeLockoutMs: document.getElementById("sen-int-range-lockout-ms"),
      valLockoutMs: document.getElementById("sen-int-val-lockout-ms"),
      rangePulseMs: document.getElementById("sen-int-range-pulse-ms"),
      valPulseMs: document.getElementById("sen-int-val-pulse-ms"),
      chkInvBeta: document.getElementById("sen-int-chk-inv-beta"),
      chkInvGamma: document.getElementById("sen-int-chk-inv-gamma"),
      chkInvAlpha: document.getElementById("sen-int-chk-inv-alpha"),

      sectionSim: document.getElementById("sen-int-sim-box"),
      badgeSimLock: document.getElementById("sen-int-sim-lock"),
      simAlpha: document.getElementById("sen-int-sim-alpha"),
      simAlphaVal: document.getElementById("sen-int-sim-alpha-val"),
      simBeta: document.getElementById("sen-int-sim-beta"),
      simBetaVal: document.getElementById("sen-int-sim-beta-val"),
      simGamma: document.getElementById("sen-int-sim-gamma"),
      simGammaVal: document.getElementById("sen-int-sim-gamma-val"),
      simBtnNeutral: document.getElementById("sen-int-sim-neutral"),
      simBtnWrap: document.getElementById("sen-int-sim-wrap"),
      simBtnShakeUp: document.getElementById("sen-int-sim-shake-up"),
      simBtnShakeDown: document.getElementById("sen-int-sim-shake-down"),
      simBtnConflict: document.getElementById("sen-int-sim-conflict"),
      simBtnStale: document.getElementById("sen-int-sim-stale"),
      simBtnWsDrop: document.getElementById("sen-int-sim-wsdrop"),
    };

    this.orientationEngine = new OrientationEngine();
    this.shakeEngine = new ShakeEngine();

    this.controller = new CommandController({
      sendRemoteCommand: async (cmd) => {
        if (typeof this.onSendCommand !== "function") {
          throw new Error("Adaptador de excavadora no disponible.");
        }
        return this.onSendCommand(cmd);
      },
      onStateChange: (snap) => this.renderControllerSnapshot(snap),
      onLog: (lvl, msg) => this.log(lvl, msg),
    });

    this.sensorManager = new SensorManager({
      onOrientation: (sample) => this.handleOrientationSample(sample),
      onMotion: (motion) => this.handleMotionSample(motion),
      onStatusChange: ({ active, detail }) => {
        this.setSensorUiState(active, detail);
        if (!active && !this.desktopSimActive) {
          this.controller.setSensorHealth(false, detail);
        }
      },
      onStale: (reason) => {
        if (this.desktopSimActive) return;
        this.log("error", `[SENSORES] ${reason}`);
        this.controller.setSensorHealth(false, reason);
      },
    });
  }

  init() {
    if (!this.el.movementGrid || !this.el.btnStart) return;
    this.buildMovementGrid();
    this.bindEvents();
    this.bindLifecycleHooks();
    this.updateCalibrationStatus(this.orientationEngine.getCalibration());
    this.setSensorUiState(false, "Sensores inactivos");
    this.renderControllerSnapshot(this.controller.getSnapshot());
    this.log("info", "Módulo Sensorial 5.2 integrado en EXCAVADORA IOT (inicia en LOCAL y DESARMADO).");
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

  recordWsEvent(payload) {
    if (!payload || typeof payload !== "object") return;
    const evento = String(payload.evento || "").toUpperCase();
    if (evento === "PING") return;
    this.controller.recordWsEvent(payload);
    if (this.isViewVisible && evento !== "CONEXION_ESTABLECIDA") {
      const cmd = payload.comando || payload.estado?.comando || evento;
      this.log("info", `[WSS RX] ${evento} · ${cmd} (id=${payload.id_comando ?? payload.estado?.id_comando ?? "--"})`);
    }
  }

  deactivateSafely(reason = "Salida de Sensores") {
    this.stopDesktopSimulator();
    this._previewCandidateCmd = null;
    this._previewCandidateSinceMs = 0;
    if (this._previewActiveCmd !== "DETENER") {
      this._previewActiveCmd = "DETENER";
      this.onLocalMirror?.({ source: "sensores", codigo: "DETENER", durationMs: 0, origen: "SENSORES-STOP", isLocal: true });
    }
    const wasActive = this.sensorManager.active;
    const hadControl = this.controller.armed || (this.controller.activeCommand && this.controller.activeCommand !== "DETENER");
    if (wasActive) {
      this.autoCalibratedHardware = false;
      this.sensorManager.stop("Sensores detenidos al salir");
      this.orientationEngine.resetFilter();
      this.shakeEngine.reset();
    }
    if (hadControl) {
      this.controller.failSafeDisarm(reason, { tryRemoteStop: true });
    }
  }

  buildMovementGrid() {
    if (!this.el.movementGrid) return;
    while (this.el.movementGrid.firstChild) {
      this.el.movementGrid.removeChild(this.el.movementGrid.firstChild);
    }
    this.moveCardMap.clear();

    for (const item of SENSOR_MOVEMENT_CARDS) {
      const card = document.createElement("div");
      card.className = "sen-int-move-card";
      card.setAttribute("data-sen-move-cmd", item.command);

      const top = document.createElement("div");
      top.className = "sen-int-move-top";

      const em = document.createElement("span");
      em.className = "sen-int-move-emoji";
      em.textContent = item.emoji;

      const code = document.createElement("span");
      code.className = "sen-int-move-code";
      code.textContent = item.id;

      top.appendChild(em);
      top.appendChild(code);

      const title = document.createElement("div");
      title.className = "sen-int-move-title";
      title.textContent = item.title;

      const move = document.createElement("div");
      move.className = "sen-int-move-cue";
      move.textContent = `${item.move} · ${item.sensor}`;

      card.appendChild(top);
      card.appendChild(title);
      card.appendChild(move);

      this.el.movementGrid.appendChild(card);
      this.moveCardMap.set(item.command, card);
    }
  }

  handleOrientationSample(sample) {
    this.latestOrientationRaw = sample;
    if (!this.controller.sensorsHealthy) {
      this.controller.setSensorHealth(true);
    }

    if (
      sample.source === "hardware" &&
      !this.autoCalibratedHardware &&
      performance.now() - this.hardwareStartTs >= 700 &&
      Number.isFinite(sample.alpha) &&
      Number.isFinite(sample.beta) &&
      Number.isFinite(sample.gamma)
    ) {
      const calRes = this.orientationEngine.calibrate(sample);
      if (calRes.ok) {
        this.autoCalibratedHardware = true;
        this.updateCalibrationStatus(calRes.calibration);
        this.log("success", "Auto-calibración 3D neutral aplicada (0.0°, 0.0°, 0.0° sin salto de ángulo).");
      }
    }

    const oriEval = this.orientationEngine.evaluate(sample);
    this.renderOrientation(oriEval);
    this.controller.processOrientation(oriEval, sample.timestampMs);
    const snap = this.controller.getSnapshot();
    this.renderConfirmAndGrid(snap, oriEval.command);

    // Sincronización continua del Gemelo 3D mientras sostienes cualquier movimiento del giroscopio
    const nowTs = sample.timestampMs || performance.now();
    const isContinuous = (c) =>
      c === "ADELANTE" ||
      c === "ATRAS" ||
      c === "GIRAR_IZQUIERDA" ||
      c === "GIRAR_DERECHA" ||
      c === "MOVER_IZQUIERDA" ||
      c === "MOVER_DERECHA" ||
      c === "SUBIR_BRAZO" ||
      c === "BAJAR_BRAZO";

    if (snap.armed) {
      this._previewActiveCmd = "DETENER";
      this._previewCandidateCmd = null;
      const act = snap.activeCommand;
      if (isContinuous(act) && nowTs - this._lastKeepAliveMirrorTs >= 420) {
        this._lastKeepAliveMirrorTs = nowTs;
        this.onLocalMirror?.({
          source: "sensores",
          codigo: act,
          durationMs: 900,
          isLocal: snap.mode !== "REMOTE",
          isKeepAlive: true,
        });
      }
    } else if (snap.mode === "LOCAL") {
      // En MODO LOCAL (0 tráfico a AWS), previsualizar en el Gemelo 3D cualquier inclinación/rotación estable
      // aunque el usuario aún no haya pulsado "Armar" (en ENVÍO REAL sigue estrictamente bloqueado si está DESARMADO).
      if (oriEval.isNeutral || !oriEval.command || oriEval.command === "DETENER") {
        this._previewCandidateCmd = null;
        this._previewCandidateSinceMs = 0;
        if (this._previewActiveCmd !== "DETENER") {
          this._previewActiveCmd = "DETENER";
          this.onLocalMirror?.({
            source: "sensores",
            codigo: "DETENER",
            durationMs: 0,
            origen: "SENSORES-LOCAL",
            isLocal: true,
          });
        }
      } else {
        if (this._previewCandidateCmd !== oriEval.command) {
          this._previewCandidateCmd = oriEval.command;
          this._previewCandidateSinceMs = nowTs;
        }
        const heldMs = nowTs - this._previewCandidateSinceMs;
        if (heldMs >= this.controller.stableConfirmMs) {
          const isNew = this._previewActiveCmd !== oriEval.command;
          if (isNew || nowTs - this._lastKeepAliveMirrorTs >= 420) {
            this._previewActiveCmd = oriEval.command;
            this._lastKeepAliveMirrorTs = nowTs;
            this.onLocalMirror?.({
              source: "sensores",
              codigo: oriEval.command,
              durationMs: 900,
              origen: "SENSORES-LOCAL",
              isLocal: true,
              isKeepAlive: !isNew,
            });
          }
        }
      }
    }
  }

  handleMotionSample(motion) {
    if (!this.controller.sensorsHealthy) {
      this.controller.setSensorHealth(true);
    }
    const shakeRes = this.shakeEngine.processSample({
      worldZ: motion.worldZ,
      horizMag: motion.horizMag ?? 0,
      rotRateMax: motion.rotRateMax ?? 0,
      timestampMs: motion.timestampMs,
    });
    if (shakeRes.pulseJustEnded && motion.source === "hardware") {
      this.orientationEngine.recenterAlphaOnly();
    }
    this.renderMotion(motion, shakeRes);
    this.controller.processShake(shakeRes, motion.timestampMs);
    const snap = this.controller.getSnapshot();
    this.renderConfirmAndGrid(
      snap,
      shakeRes.triggeredCommand || shakeRes.activeCommand
    );

    // En MODO LOCAL (0 tráfico a AWS), reflejar también sacudidas verticales ↑/↓ en el Gemelo 3D
    if (!snap.armed && snap.mode === "LOCAL") {
      if (shakeRes.triggeredCommand) {
        this._previewActiveCmd = shakeRes.triggeredCommand;
        this.onLocalMirror?.({
          source: "sensores",
          codigo: shakeRes.triggeredCommand,
          durationMs: 850,
          origen: "SENSORES-LOCAL",
          isLocal: true,
        });
      } else if (shakeRes.pulseJustEnded && this._previewActiveCmd !== "DETENER") {
        this._previewActiveCmd = "DETENER";
        this.onLocalMirror?.({
          source: "sensores",
          codigo: "DETENER",
          durationMs: 0,
          origen: "SENSORES-LOCAL",
          isLocal: true,
        });
      }
    }
  }

  calibrateCurrent() {
    if (!this.latestOrientationRaw) {
      this.log("warn", "Activa los sensores (o el simulador local) antes de calibrar.");
      return;
    }
    const res = this.orientationEngine.calibrate(this.latestOrientationRaw);
    if (!res.ok) {
      this.log("warn", res.reason);
      return;
    }
    this.autoCalibratedHardware = true;
    this.updateCalibrationStatus(res.calibration);
    const reEval = this.orientationEngine.evaluate(this.latestOrientationRaw);
    this.renderOrientation(reEval);
    this.controller.processOrientation(reEval, performance.now());
    this.log(
      "success",
      `Neutral calibrado (α ${res.calibration.alpha0.toFixed(0)}°, β ${res.calibration.beta0.toFixed(0)}°, γ ${res.calibration.gamma0.toFixed(0)}°).`
    );
  }

  stopDesktopSimulator() {
    this.desktopSimActive = false;
    if (this.desktopSimTimer !== null) {
      window.clearInterval(this.desktopSimTimer);
      this.desktopSimTimer = null;
    }
  }

  ensureDesktopSimulatorLoop() {
    if (this.controller.mode !== "LOCAL") {
      this.log("warn", "Simulador de escritorio bloqueado en modo Envío Real.");
      return false;
    }
    if (!this.desktopSimActive) {
      this.desktopSimActive = true;
      this.controller.setSensorHealth(true);
      this.setSensorUiState(true, "Simulador local");
      this.desktopSimTimer = window.setInterval(() => {
        if (this.controller.mode !== "LOCAL" || !this.desktopSimActive) {
          this.stopDesktopSimulator();
          return;
        }
        const nowMs = performance.now();
        this.handleOrientationSample({
          alpha: this.simState.alpha,
          beta: this.simState.beta,
          gamma: this.simState.gamma,
          timestampMs: nowMs,
          source: "desktop-sim",
        });
        this.handleMotionSample({
          ax: 0,
          ay: 0,
          az: 0,
          worldZ: 0,
          accelerationSource: "desktop-sim",
          timestampMs: nowMs,
          source: "desktop-sim",
        });
      }, 60);
    }
    return true;
  }

  injectSimulatedShake(direction) {
    if (!this.ensureDesktopSimulatorLoop()) return;
    const sign = direction === "UP" ? 1 : -1;
    const baseTs = performance.now();
    this.log("info", `[SIM LOCAL] Sacudida ${direction} (+impulso y frenado a 180 ms)...`);

    this.handleMotionSample({
      ax: 0,
      ay: 0,
      az: sign * 9.2,
      worldZ: sign * 9.2,
      horizMag: 0,
      rotRateMax: 0,
      accelerationSource: "desktop-sim",
      timestampMs: baseTs,
      source: "desktop-sim",
    });

    window.setTimeout(() => {
      if (this.controller.mode !== "LOCAL") return;
      this.handleMotionSample({
        ax: 0,
        ay: 0,
        az: -sign * 4.8,
        worldZ: -sign * 4.8,
        horizMag: 0,
        rotRateMax: 0,
        accelerationSource: "desktop-sim",
        timestampMs: performance.now(),
        source: "desktop-sim",
      });
    }, 180);
  }

  bindEvents() {
    this.el.btnStart?.addEventListener("click", async () => {
      this.stopDesktopSimulator();
      this.autoCalibratedHardware = false;
      this.hardwareStartTs = performance.now();
      this.orientationEngine.resetFilter();
      const res = await this.sensorManager.start();
      this.log(res.ok ? "success" : "warn", res.ok ? "Sensores activos (giroscopio + acelerómetro)." : res.reason);
    });

    this.el.btnStop?.addEventListener("click", () => {
      this.stopDesktopSimulator();
      this.autoCalibratedHardware = false;
      this._previewCandidateCmd = null;
      this._previewActiveCmd = "DETENER";
      this.onLocalMirror?.({ source: "sensores", codigo: "DETENER", durationMs: 0, origen: "SENSORES-STOP", isLocal: true });
      this.sensorManager.stop("Sensores desactivados");
      this.orientationEngine.resetFilter();
      this.shakeEngine.reset();
      this.controller.failSafeDisarm("Desactivación manual de sensores", { tryRemoteStop: true });
    });

    this.el.btnCalibrate?.addEventListener("click", () => this.calibrateCurrent());
    this.el.btnResetCal?.addEventListener("click", () => {
      this.updateCalibrationStatus(this.orientationEngine.resetCalibration());
      this.log("info", "Calibración restablecida a 0°.");
    });

    this.el.btnModeLocal?.addEventListener("click", () => this.controller.setMode("LOCAL"));
    this.el.btnModeRemote?.addEventListener("click", () => {
      this.stopDesktopSimulator();
      const res = this.controller.setMode("REMOTE");
      if (res.ok && !this.sensorManager.active) {
        this.controller.setSensorHealth(false);
        this.setSensorUiState(false, "Activa sensores reales");
      }
    });

    // Habilitación mantenida (dead-man switch)
    const holdBtn = this.el.btnHoldEnable;
    if (holdBtn) {
      const pressHold = (e) => {
        if (e.type === "pointerdown" && e.button !== undefined && e.button !== 0) return;
        e.preventDefault();
        if (e.pointerId !== undefined) {
          try { holdBtn.setPointerCapture?.(e.pointerId); } catch { /* noop */ }
        }
        // Auto-calibrar postura cómoda actual del teléfono al presionar el botón de habilitación
        if (this.latestOrientationRaw && this.latestOrientationRaw.source === "hardware") {
          const calRes = this.orientationEngine.calibrate(this.latestOrientationRaw);
          if (calRes.ok) {
            this.autoCalibratedHardware = true;
            this.updateCalibrationStatus(calRes.calibration);
            const reEval = this.orientationEngine.evaluate(this.latestOrientationRaw);
            this.renderOrientation(reEval);
            this.controller.processOrientation(reEval, performance.now());
          }
        }
        this.controller.setHoldActive(true);
      };
      const releaseHold = () => {
        if (this.controller.holdActive || (this.controller.armed && !this.controller.continuousArm)) {
          this.controller.setHoldActive(false);
        }
      };
      holdBtn.addEventListener("pointerdown", pressHold);
      holdBtn.addEventListener("pointerup", releaseHold);
      holdBtn.addEventListener("pointercancel", releaseHold);
      holdBtn.addEventListener("contextmenu", (e) => e.preventDefault());
      window.addEventListener("blur", () => {
        if (this.controller.armed || this.controller.holdActive) {
          this.controller.setHoldActive(false);
        }
      });
    }

    // Calibrar aquí y armar manos libres (9 movimientos)
    this.el.btnContinuousArm?.addEventListener("click", async () => {
      const nextArm = !(this.controller.armed && this.controller.continuousArm);
      if (nextArm && !this.sensorManager.active && !this.desktopSimActive) {
        this.stopDesktopSimulator();
        this.autoCalibratedHardware = false;
        this.hardwareStartTs = performance.now();
        this.orientationEngine.resetFilter();
        const startRes = await this.sensorManager.start();
        if (!startRes.ok) {
          this.log("warn", startRes.reason);
          return;
        }
        this.log("info", "Sensores activados: esperando lectura estable para calibrar y armar...");
        await new Promise((r) => window.setTimeout(r, 450));
      }
      if (nextArm && this.latestOrientationRaw && this.latestOrientationRaw.source === "hardware") {
        const calRes = this.orientationEngine.calibrate(this.latestOrientationRaw);
        if (calRes.ok) {
          this.autoCalibratedHardware = true;
          this.updateCalibrationStatus(calRes.calibration);
          const reEval = this.orientationEngine.evaluate(this.latestOrientationRaw);
          this.renderOrientation(reEval);
          this.controller.processOrientation(reEval, performance.now());
        }
      }
      this.controller.setContinuousArm(nextArm);
    });

    // DETENER prioritario (0 ms)
    this.el.btnPriorityStop?.addEventListener("click", () => {
      this.shakeEngine.reset();
      this._previewCandidateCmd = null;
      this._previewActiveCmd = "DETENER";
      this.onLocalMirror?.({ source: "sensores", codigo: "DETENER", durationMs: 0, origen: "PRIORIDAD-DETENER", isLocal: true });
      this.controller.requestPriorityStop("Botón DETENER prioritario (Sensores)");
    });

    window.addEventListener("keydown", (e) => {
      if (!this.isViewVisible) return;
      const tag = String(e.target?.tagName || "").toUpperCase();
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space" || e.code === "Escape") {
        e.preventDefault();
        this.shakeEngine.reset();
        this.controller.requestPriorityStop(`Atajo teclado (${e.code})`);
      } else if (e.key === "c" || e.key === "C") {
        this.calibrateCurrent();
      }
    });

    // Mecanismos auxiliares 09..12
    this.el.mechButtons?.forEach((btn) => {
      btn.addEventListener("click", () => {
        const cmd = btn.getAttribute("data-sen-mech-cmd");
        if (cmd) this.controller.triggerManualMechanism(cmd);
      });
    });

    // Parámetros ajustables y signos
    this.el.rangeTrackDz?.addEventListener("input", (e) => {
      const v = Number(e.target.value);
      if (this.el.valTrackDz) this.el.valTrackDz.textContent = `${v}°`;
      this.orientationEngine.updateConfig({ trackDeadzoneDeg: v });
    });
    this.el.rangeCabinDz?.addEventListener("input", (e) => {
      const v = Number(e.target.value);
      if (this.el.valCabinDz) this.el.valCabinDz.textContent = `${v}°`;
      this.orientationEngine.updateConfig({ cabinDeadzoneDeg: v });
    });
    this.el.rangeStableMs?.addEventListener("input", (e) => {
      const v = Number(e.target.value);
      if (this.el.valStableMs) this.el.valStableMs.textContent = `${v} ms`;
      this.controller.setStableConfirmMs(v);
    });
    this.el.rangeShakeMs2?.addEventListener("input", (e) => {
      const v = Number(e.target.value);
      if (this.el.valShakeMs2) this.el.valShakeMs2.textContent = `${v.toFixed(1)} m/s²`;
      this.shakeEngine.updateConfig({ thresholdMs2: v });
    });
    this.el.rangeLockoutMs?.addEventListener("input", (e) => {
      const v = Number(e.target.value);
      if (this.el.valLockoutMs) this.el.valLockoutMs.textContent = `${v} ms`;
      this.shakeEngine.updateConfig({ lockoutMs: v });
    });
    this.el.rangePulseMs?.addEventListener("input", (e) => {
      const v = Number(e.target.value);
      if (this.el.valPulseMs) this.el.valPulseMs.textContent = `${v} ms`;
      this.shakeEngine.updateConfig({ pulseDurationMs: v });
    });

    this.el.chkInvBeta?.addEventListener("change", (e) => this.orientationEngine.updateConfig({ invertBeta: e.target.checked }));
    this.el.chkInvGamma?.addEventListener("change", (e) => this.orientationEngine.updateConfig({ invertGamma: e.target.checked }));
    this.el.chkInvAlpha?.addEventListener("change", (e) => this.orientationEngine.updateConfig({ invertAlpha: e.target.checked }));

    // Simulador escritorio SOLO LOCAL
    const bindSim = (inputEl, valEl, axis) => {
      inputEl?.addEventListener("input", (e) => {
        if (!this.ensureDesktopSimulatorLoop()) return;
        const v = Number(e.target.value);
        this.simState[axis] = v;
        if (valEl) valEl.textContent = `${v}°`;
      });
    };
    bindSim(this.el.simAlpha, this.el.simAlphaVal, "alpha");
    bindSim(this.el.simBeta, this.el.simBetaVal, "beta");
    bindSim(this.el.simGamma, this.el.simGammaVal, "gamma");

    this.el.simBtnNeutral?.addEventListener("click", () => {
      if (!this.ensureDesktopSimulatorLoop()) return;
      this.simState = { alpha: 0, beta: 0, gamma: 0 };
      if (this.el.simAlpha) this.el.simAlpha.value = "0";
      if (this.el.simBeta) this.el.simBeta.value = "0";
      if (this.el.simGamma) this.el.simGamma.value = "0";
      if (this.el.simAlphaVal) this.el.simAlphaVal.textContent = "0°";
      if (this.el.simBetaVal) this.el.simBetaVal.textContent = "0°";
      if (this.el.simGammaVal) this.el.simGammaVal.textContent = "0°";
      this.orientationEngine.resetCalibration();
      this.orientationEngine.resetFilter();
      this.handleOrientationSample({ ...this.simState, timestampMs: performance.now(), source: "desktop-sim" });
    });

    this.el.simBtnWrap?.addEventListener("click", () => {
      if (!this.ensureDesktopSimulatorLoop()) return;
      this.orientationEngine.resetFilter();
      this.orientationEngine.calibrate({ alpha: 359, beta: 0, gamma: 0 });
      this.updateCalibrationStatus(this.orientationEngine.getCalibration());
      this.simState = { alpha: 42, beta: 0, gamma: 0 };
      if (this.el.simAlpha) this.el.simAlpha.value = "42";
      if (this.el.simAlphaVal) this.el.simAlphaVal.textContent = "42°";
      this.log("info", "[SIM LOCAL] Cruce circular 359°→42° (Δα = +43° sin salto → Cabina Izq.).");
    });

    this.el.simBtnShakeUp?.addEventListener("click", () => this.injectSimulatedShake("UP"));
    this.el.simBtnShakeDown?.addEventListener("click", () => this.injectSimulatedShake("DOWN"));
    this.el.simBtnConflict?.addEventListener("click", () => {
      if (!this.ensureDesktopSimulatorLoop()) return;
      this.simState = { alpha: 0, beta: -44, gamma: 44 };
      if (this.el.simBeta) this.el.simBeta.value = "-44";
      if (this.el.simGamma) this.el.simGamma.value = "44";
      if (this.el.simBetaVal) this.el.simBetaVal.textContent = "-44°";
      if (this.el.simGammaVal) this.el.simGammaVal.textContent = "44°";
      this.log("warn", "[SIM LOCAL] Conflicto simultáneo β=-44° y γ=+44° → DETENER.");
    });
    this.el.simBtnStale?.addEventListener("click", () => {
      this.stopDesktopSimulator();
      this.controller.setSensorHealth(false, "Simulación local: pérdida de sensores (> 900 ms)");
    });
    this.el.simBtnWsDrop?.addEventListener("click", () => {
      this.controller.failSafeDisarm("Prueba de caída WSS simulada", { tryRemoteStop: false, markError: true });
    });

    this.el.btnClearConsole?.addEventListener("click", () => {
      if (!this.el.consoleList) return;
      while (this.el.consoleList.firstChild) {
        this.el.consoleList.removeChild(this.el.consoleList.lastChild);
      }
      if (this.el.lblConsoleCount) this.el.lblConsoleCount.textContent = `0/${this.maxLogs}`;
    });
  }

  bindLifecycleHooks() {
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && (this.controller.armed || this.sensorManager.active)) {
        this.controller.failSafeDisarm("Pantalla oculta (visibilitychange)", { tryRemoteStop: true });
      }
    });
    window.addEventListener("pagehide", () => this.deactivateSafely("Salida de página"));
  }

  setSensorUiState(active, text) {
    if (this.el.btnStart) this.el.btnStart.disabled = active;
    if (this.el.btnStop) this.el.btnStop.disabled = !active;
    if (this.el.lblSensorState) {
      this.el.lblSensorState.textContent = text || (active ? "Sensores activos" : "Sensores inactivos");
      this.el.lblSensorState.className = active ? "badge-soft badge-emerald" : "badge-soft badge-purple";
    }
  }

  updateCalibrationStatus(cal) {
    if (!this.el.lblCalStatus) return;
    if (cal?.calibrated) {
      this.el.lblCalStatus.textContent = `Neutral: α${cal.alpha0.toFixed(0)}° β${cal.beta0.toFixed(0)}° γ${cal.gamma0.toFixed(0)}°`;
    } else {
      this.el.lblCalStatus.textContent = "Sin calibrar";
    }
  }

  renderOrientation(oriEval) {
    if (!oriEval) return;
    const rel = oriEval.relative || { alpha: 0, beta: 0, gamma: 0 };
    const raw = oriEval.raw || { alpha: 0, beta: 0, gamma: 0 };

    if (this.el.valAlphaRel) this.el.valAlphaRel.textContent = `${rel.alpha >= 0 ? "+" : ""}${rel.alpha.toFixed(0)}°`;
    if (this.el.valBetaRel) this.el.valBetaRel.textContent = `${rel.beta >= 0 ? "+" : ""}${rel.beta.toFixed(0)}°`;
    if (this.el.valGammaRel) this.el.valGammaRel.textContent = `${rel.gamma >= 0 ? "+" : ""}${rel.gamma.toFixed(0)}°`;
    if (this.el.valAlphaRaw) this.el.valAlphaRaw.textContent = oriEval.raw ? `Abs ${raw.alpha.toFixed(0)}°` : "Abs --";
    if (this.el.valBetaRaw) this.el.valBetaRaw.textContent = oriEval.raw ? `Abs ${raw.beta.toFixed(0)}°` : "Abs --";
    if (this.el.valGammaRaw) this.el.valGammaRaw.textContent = oriEval.raw ? `Abs ${raw.gamma.toFixed(0)}°` : "Abs --";

    if (this.el.phone3d) {
      const rx = clamp(-rel.beta, -55, 55);
      const ry = clamp(rel.gamma, -55, 55);
      const rz = clamp(-rel.alpha * 0.65, -45, 45);
      this.el.phone3d.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg) rotateZ(${rz}deg)`;
    }
    if (this.el.phoneDot) {
      this.el.phoneDot.style.transform = `translate(${clamp(rel.gamma * 0.45, -18, 18)}px, ${clamp(rel.beta * 0.45, -24, 24)}px)`;
    }
    if (this.el.phoneCmd) {
      this.el.phoneCmd.textContent = oriEval.command || oriEval.status || "NEUTRAL";
    }
    if (this.el.stageGesture) {
      this.el.stageGesture.textContent = oriEval.command || oriEval.status || "NEUTRAL";
    }
    if (this.el.stageGestureDetail) {
      this.el.stageGestureDetail.textContent = oriEval.gestureLabel;
    }
  }

  renderMotion(motion, shakeRes) {
    if (motion) {
      if (this.el.valAx) this.el.valAx.textContent = motion.ax.toFixed(1);
      if (this.el.valAy) this.el.valAy.textContent = motion.ay.toFixed(1);
      if (this.el.valAz) this.el.valAz.textContent = motion.az.toFixed(1);
      if (this.el.lblWorldZ) this.el.lblWorldZ.textContent = `${motion.worldZ >= 0 ? "+" : ""}${motion.worldZ.toFixed(1)} m/s²`;
      if (this.el.lblAccelSource) {
        this.el.lblAccelSource.textContent =
          motion.accelerationSource === "linear"
            ? "Acel.: Lineal"
            : motion.accelerationSource === "imu-gravity-removed"
              ? "Acel.: IMU sin grav."
              : motion.accelerationSource === "lpf-gravity-removed"
                ? "Acel.: LPF"
                : "Acel.: Sim";
      }
      if (this.el.worldZNeedle) {
        const pct = clamp(50 + (motion.worldZ / 10) * 50, 3, 97);
        this.el.worldZNeedle.style.left = `${pct}%`;
      }
    }
    if (shakeRes && this.el.badgeShakeState) {
      this.el.badgeShakeState.textContent = `Pala: ${shakeRes.state}`;
      this.el.badgeShakeState.className =
        shakeRes.state === "PULSE_ACTIVE"
          ? "badge-soft badge-emerald"
          : shakeRes.state === "IDLE"
            ? "badge-soft badge-neutral"
            : "badge-soft badge-cyan";
    }
  }

  renderControllerSnapshot(snap) {
    if (!snap) return;
    const isRemote = snap.mode === "REMOTE";

    if (this.el.btnModeLocal) {
      this.el.btnModeLocal.classList.toggle("active", !isRemote);
      this.el.btnModeLocal.setAttribute("aria-pressed", String(!isRemote));
    }
    if (this.el.btnModeRemote) {
      this.el.btnModeRemote.classList.toggle("active", isRemote);
      this.el.btnModeRemote.setAttribute("aria-pressed", String(isRemote));
      this.el.btnModeRemote.disabled = !snap.canArmRemote;
    }

    if (this.el.sectionSim) {
      this.el.sectionSim.querySelectorAll("input, button").forEach((c) => {
        c.disabled = isRemote;
      });
      this.el.sectionSim.classList.toggle("sen-sim-locked", isRemote);
    }
    if (this.el.badgeSimLock) {
      this.el.badgeSimLock.textContent = isRemote ? "Bloqueado en Real" : "Solo Local";
      this.el.badgeSimLock.className = isRemote ? "badge bg-danger rounded-pill ms-1" : "badge-soft badge-emerald ms-1";
    }

    if (this.el.btnHoldEnable) {
      this.el.btnHoldEnable.classList.toggle("is-holding", Boolean(snap.armed && snap.holdActive));
      this.el.btnHoldEnable.setAttribute("aria-pressed", String(Boolean(snap.armed && snap.holdActive)));
    }
    if (this.el.lblHoldBtn) {
      this.el.lblHoldBtn.textContent = snap.armed && snap.holdActive
        ? "ARMADO · SUELTA PARA DETENER"
        : "MANTÉN PRESIONADO PARA HABILITAR";
    }

    if (this.el.btnContinuousArm) {
      const hfArmed = Boolean(snap.armed && snap.continuousArm);
      this.el.btnContinuousArm.classList.toggle("is-armed", hfArmed);
      this.el.btnContinuousArm.setAttribute("aria-pressed", String(hfArmed));
      this.el.btnContinuousArm.disabled = isRemote && !snap.canArmRemote && !snap.armed;
    }
    if (this.el.lblContinuousArm) {
      this.el.lblContinuousArm.textContent = snap.armed && snap.continuousArm
        ? "MANOS LIBRES ACTIVO · TOCA PARA DESARMAR Y DETENER"
        : "CALIBRAR AQUÍ Y ARMAR MANOS LIBRES (9 movimientos)";
    }

    if (this.el.badgeSystemState) {
      this.el.badgeSystemState.textContent = `ESTADO: ${snap.systemState}`;
      const cls = {
        DESARMADO: "badge-soft badge-purple",
        LOCAL: "badge-soft badge-cyan",
        ARMADO: "badge-soft badge-emerald",
        ENVIANDO: "badge bg-warning text-dark rounded-pill",
        ERROR: "badge bg-danger rounded-pill",
      }[snap.systemState] || "badge-soft badge-purple";
      this.el.badgeSystemState.className = cls;
    }
    if (this.el.badgeModeState) {
      this.el.badgeModeState.textContent = isRemote ? "MODO: ENVÍO REAL" : "MODO: LOCAL";
      this.el.badgeModeState.className = isRemote ? "badge bg-danger rounded-pill" : "badge bg-info text-dark rounded-pill";
    }
    if (this.el.lblArmHint) {
      if (snap.orientationSuspended) {
        this.el.lblArmHint.textContent = "Orientación suspendida durante sacudida";
      } else if (snap.armed && snap.requiresNeutralReset) {
        this.el.lblArmHint.textContent = "Regresa a neutral para el siguiente giro";
      } else if (snap.armBlockReason && !snap.armed) {
        this.el.lblArmHint.textContent = snap.armBlockReason;
      } else {
        this.el.lblArmHint.textContent = "Neutral requerido · Soltar = DETENER";
      }
    }

    if (snap.lastRequested) {
      if (this.el.stageRequested) this.el.stageRequested.textContent = `#${snap.lastRequested.id_comando} ${snap.lastRequested.nombre}`;
      if (this.el.stageRequestedDetail) this.el.stageRequestedDetail.textContent = `${snap.lastRequested.mode} · Seq #${snap.lastRequested.seq}`;
      if (snap.lastRequested.seq !== this._lastMirroredSeq) {
        this._lastMirroredSeq = snap.lastRequested.seq;
        // En modo REMOTE, app.js executeSensorCommand() ya espejea el comando con httpStatus/origen
        // (evitando doble alternancia en LUZ_LED / CONTROL_REMOTO). En LOCAL lo espejeamos aquí.
        if (!isRemote) {
          const cmdName = snap.lastRequested.nombre;
          const dur =
            cmdName === "DETENER"
              ? 0
              : cmdName === "SUBIR_BRAZO" || cmdName === "BAJAR_BRAZO"
                ? 850
                : 1200;
          this.onLocalMirror?.({
            source: "sensores",
            codigo: cmdName,
            durationMs: dur,
            origen: "SENSORES-LOCAL",
            isLocal: true,
          });
        }
      }
    }
    if (snap.lastHttpResult) {
      if (this.el.stageHttp) {
        this.el.stageHttp.textContent = snap.lastHttpResult.status;
        this.el.stageHttp.className =
          snap.lastHttpResult.ok === true
            ? "sen-stage-val text-success"
            : snap.lastHttpResult.ok === false
              ? "sen-stage-val text-danger"
              : "sen-stage-val text-warning";
      }
      if (this.el.stageHttpDetail) this.el.stageHttpDetail.textContent = snap.lastHttpResult.detail;
    }
    if (snap.lastWsEvent) {
      if (this.el.stageWs) {
        this.el.stageWs.textContent = `${snap.lastWsEvent.comando} (${snap.lastWsEvent.correlated ? "OK" : "RX"})`;
      }
      if (this.el.stageWsDetail) {
        this.el.stageWsDetail.textContent = `${snap.lastWsEvent.evento} · red WSS (sin watchdog HW)`;
      }
    }

    this.renderConfirmAndGrid(snap);
  }

  renderConfirmAndGrid(snap, detectedCmd = null) {
    if (!snap) return;
    const prog = snap.confirmProgress || { active: false, percent: 0, command: null };
    const activeCmd = snap.activeCommand;

    if (this.el.lblConfirmTitle) {
      if (prog.active && prog.command) {
        this.el.lblConfirmTitle.textContent = `Confirmando: ${prog.command} (${prog.elapsedMs}/${prog.thresholdMs} ms)`;
      } else if (activeCmd && activeCmd !== "DETENER") {
        this.el.lblConfirmTitle.textContent = `ACTIVO: ${activeCmd}`;
      } else {
        this.el.lblConfirmTitle.textContent = snap.armed ? "Armado · Posición neutral (DETENER)" : "En espera · Posición neutral";
      }
    }

    const pct = prog.active ? prog.percent : activeCmd && activeCmd !== "DETENER" ? 100 : 0;
    if (this.el.lblConfirmPct) {
      this.el.lblConfirmPct.textContent = prog.active ? `${pct}%` : activeCmd && activeCmd !== "DETENER" ? "ACTIVO" : "0%";
    }
    if (this.el.barConfirmFill) {
      this.el.barConfirmFill.style.width = `${pct}%`;
      this.el.barConfirmFill.classList.toggle("is-active", !prog.active && Boolean(activeCmd && activeCmd !== "DETENER"));
    }

    for (const [cmd, el] of this.moveCardMap.entries()) {
      const isConfirm = Boolean(prog.active && prog.command === cmd) || (detectedCmd === cmd && activeCmd !== cmd);
      const isAct = activeCmd === cmd && cmd !== "DETENER";
      const isStop = cmd === "DETENER" && (!activeCmd || activeCmd === "DETENER");
      el.classList.toggle("is-confirming", isConfirm && !isAct);
      el.classList.toggle("is-active", isAct);
      el.classList.toggle("is-stop-active", isStop);
    }
  }

  log(level, message) {
    if (!this.el.consoleList) return;
    const safeLevel = ["info", "success", "warn", "error"].includes(level) ? level : "info";
    const row = document.createElement("div");
    row.className = "cv-int-log-row";

    const ts = document.createElement("span");
    ts.className = "cv-int-log-time";
    ts.textContent = `[${formatClock()}]`;

    const msg = document.createElement("span");
    msg.className = `cv-log-${safeLevel}`;
    msg.textContent = String(message ?? "");

    row.appendChild(ts);
    row.appendChild(msg);
    this.el.consoleList.prepend(row);

    while (this.el.consoleList.children.length > this.maxLogs) {
      this.el.consoleList.removeChild(this.el.consoleList.lastChild);
    }
    if (this.el.lblConsoleCount) {
      this.el.lblConsoleCount.textContent = `${this.el.consoleList.children.length}/${this.maxLogs}`;
    }
  }
}
