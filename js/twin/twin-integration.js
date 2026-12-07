/**
 * @file twin-integration.js
 * Adaptador modular del Gemelo Digital 3D (Práctica 5.4) integrado dentro de EXCAVADORA IOT.
 *
 * PRINCIPIOS SOLID & SEGURIDAD:
 * - Reutiliza los motores puros (`excavator-kinematics.js`, `excavator-model-970.js`,
 *   `twin-viewer.js`, `twin-ws-sync.js`, `twin-arbiter.js`).
 * - CERO inyección de HTML crudo (`innerHTML`): todo usa `textContent` y `createElement`.
 * - Inicia en modo `DEMO` local (cero tráfico físico) y `REAL` desarmado por defecto.
 * - Render WebGL inicializado bajo demanda y pausado al salir de la pestaña para máximo rendimiento.
 * - Destellos pastel 3D ✨ activables/desactivables, 6 vistas, pantalla completa y exportación `.glb`.
 */

import { ExcavatorKinematics } from "./excavator-kinematics.js";
import { ExcavatorTwinViewer, CAMERA_PRESETS } from "./twin-viewer.js";
import { TwinWsSync } from "./twin-ws-sync.js";
import { TwinArbiter, INPUT_SOURCES } from "./twin-arbiter.js";
import { COMMAND_KINEMATICS_MAP, DIMENSIONAL_TABLE } from "./twin-specs.js";

function formatClock(ts = Date.now()) {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function setPill(el, tone, text) {
  if (!el) return;
  el.textContent = text;
  el.className = `twin-pill twin-pill-${tone}`;
}

const LOCAL_DEMO_STEPS = [
  { codigo: "LUZ_LED", origen: "WEB-LUZ-ON", durationMs: 450, waitMs: 550, label: "Encender LED techo" },
  { codigo: "ADELANTE", durationMs: 1100, waitMs: 1200, label: "Avanzar orugas (+X)" },
  { codigo: "BAJAR_BRAZO", durationMs: 1450, waitMs: 1550, label: "Bajar brazo y excavar" },
  { codigo: "SUBIR_BRAZO", durationMs: 1750, waitMs: 1850, label: "Elevar carga con cucharón" },
  { codigo: "GIRAR_IZQUIERDA", durationMs: 1150, waitMs: 1250, label: "Girar cabina 360° (Izq.)" },
  { codigo: "GIRAR_DERECHA", durationMs: 1150, waitMs: 1250, label: "Regresar cabina al frente" },
  { codigo: "MOVER_DERECHA", durationMs: 900, waitMs: 1000, label: "Giro diferencial orugas" },
  { codigo: "ATRAS", durationMs: 1100, waitMs: 1200, label: "Retroceder a posición" },
  { codigo: "DETENER", durationMs: 0, waitMs: 300, label: "Paro final seguro" },
];

export class ExcavatorTwinController {
  /**
   * @param {object} deps
   * @param {function(object): Promise<object>} deps.onSendRealCommand Enlace a PlatformApp.executeTwinCommand
   * @param {function(string): void} [deps.onSwitchTab] Permite navegar rápido a otra pestaña si se solicita
   */
  constructor({ onSendRealCommand, onSwitchTab = () => {} }) {
    this.onSendRealCommand = onSendRealCommand;
    this.onSwitchTab = onSwitchTab;

    this.isViewVisible = false;
    this.viewer = null;
    this.pivotsVisible = false;
    this.sparklesEnabled = true;
    this.localDemoRunning = false;
    this.localDemoAbort = null;

    this.kinematics = new ExcavatorKinematics();

    this.wsSync = new TwinWsSync({
      vehicleId: 1,
      onValidCommandEvent: (ev) => this.handleValidatedWsCommand(ev),
      onStatusUpdate: (snap) => this.renderSyncLayers(snap),
    });

    this.arbiter = new TwinArbiter({
      onApplyLocal3D: ({ codigo, durationMs, origen, isStop }) => {
        if (isStop || codigo === "DETENER") {
          this.kinematics.emergencyStop();
        } else {
          this.kinematics.applyCommand(codigo, { durationMs, origen });
        }
        this.viewer?.triggerCommandSparkles(codigo);
        this.viewer?.applyPoseNow();
      },
      onDispatchReal: async (payload) => {
        if (typeof this.onSendRealCommand !== "function") {
          throw new Error("Adaptador REST de EXCAVADORA IOT no disponible.");
        }
        const res = await this.onSendRealCommand(payload);
        this.wsSync.recordHttpAcceptance({
          status: res?.status || 200,
          codigo: payload.codigo,
          latencyMs: res?.latencyMs || 0,
          accepted: true,
        });
        return res;
      },
      onStateChange: (state) => this.renderArbiterState(state),
      onLog: ({ message, level, at }) => this.log(message, level, at),
    });

    this.el = {
      // Escenario 3D y HUD
      stageShell: document.getElementById("twin-stage-shell"),
      viewport: document.getElementById("twin-viewport"),
      loadingBox: document.getElementById("twin-loading"),
      errorBox: document.getElementById("twin-error-box"),
      badgeFps: document.getElementById("twin-badge-fps"),
      badgePoseMode: document.getElementById("twin-badge-pose"),
      badgeLastCmd: document.getElementById("twin-badge-lastcmd"),
      badgeMode: document.getElementById("twin-badge-mode"),
      badgeSafetyWarn: document.getElementById("twin-safety-warn"),

      // Controles de cámara y visual
      camButtons: document.querySelectorAll("[data-twin-cam]"),
      btnZoomIn: document.getElementById("twin-btn-zoom-in"),
      btnZoomOut: document.getElementById("twin-btn-zoom-out"),
      btnPivots: document.getElementById("twin-btn-pivots"),
      btnSparkles: document.getElementById("twin-btn-sparkles"),
      btnFullscreen: document.getElementById("twin-btn-fullscreen"),
      btnExportGlb: document.getElementById("twin-btn-glb"),
      btnLoadGlb: document.getElementById("twin-btn-load-glb"),
      inputGlbFile: document.getElementById("twin-glb-file"),
      btnResetPose: document.getElementById("twin-btn-reset"),

      // Modo DEMO / REAL + Seguridad + Árbitro 4 entradas
      btnModeDemo: document.getElementById("twin-mode-demo"),
      btnModeReal: document.getElementById("twin-mode-real"),
      chkWatchdog: document.getElementById("twin-chk-watchdog"),
      btnArmReal: document.getElementById("twin-btn-arm-real"),
      btnStop: document.getElementById("twin-btn-stop"),
      btnDemoSeq: document.getElementById("twin-btn-demo-seq"),
      sourceButtons: document.querySelectorAll("[data-twin-source]"),
      padButtons: document.querySelectorAll("[data-twin-cmd]"),

      // Columna derecha: 3 capas + cinemática + bitácora + calibración + tabla
      httpBadge: document.getElementById("twin-http-badge"),
      httpDetail: document.getElementById("twin-http-detail"),
      wsBadge: document.getElementById("twin-ws-badge"),
      wsDetail: document.getElementById("twin-ws-detail"),
      telemetryBadge: document.getElementById("twin-telemetry-badge"),

      valPos: document.getElementById("twin-val-pos"),
      valCab: document.getElementById("twin-val-cab"),
      valBucketY: document.getElementById("twin-val-buckety"),
      valPistons: document.getElementById("twin-val-pistons"),

      logList: document.getElementById("twin-log-list"),
      btnClearLog: document.getElementById("twin-btn-clearlog"),

      // Sliders de calibración Fase 1/2
      slCycle: document.getElementById("twin-sl-cycle"),
      slPlat: document.getElementById("twin-sl-plat"),
      slBoom: document.getElementById("twin-sl-boom"),
      slStick: document.getElementById("twin-sl-stick"),
      slBucket: document.getElementById("twin-sl-bucket"),
      slSpdTrack: document.getElementById("twin-sl-spd-track"),
      slSpdCab: document.getElementById("twin-sl-spd-cab"),
      slSpdArm: document.getElementById("twin-sl-spd-arm"),
      lblSpdTrack: document.getElementById("twin-val-spd-track"),
      lblSpdCab: document.getElementById("twin-val-spd-cab"),
      lblSpdArm: document.getElementById("twin-val-spd-arm"),
      lblCycle: document.getElementById("twin-val-cycle"),
      lblPlat: document.getElementById("twin-val-plat"),
      lblBoom: document.getElementById("twin-val-boom"),
      lblStick: document.getElementById("twin-val-stick"),
      lblBucket: document.getElementById("twin-val-bucket"),

      dimsBody: document.getElementById("twin-dims-body"),
      mapList: document.getElementById("twin-map-list"),
    };
  }

  init() {
    if (!this.el.viewport) return;
    this.buildReferenceTables();
    this.bindEvents();
    this.bindLifecycleHooks();
    this.renderArbiterState(this.arbiter.getState());
    this.renderSyncLayers(this.wsSync.getSnapshot());
    this.log("Gemelo Digital 970 TRUCK (1:64) listo en DEMO local (sin escritura física).", "info");
  }

  ensureViewerReady() {
    if (this.viewer) return true;
    try {
      this.viewer = new ExcavatorTwinViewer({
        container: this.el.viewport,
        kinematics: this.kinematics,
        onTelemetry: ({ fps, pose }) => this.renderLiveTelemetry(fps, pose),
        onError: (msg) => this.showViewerError(msg),
      }).init();
      this.el.loadingBox?.classList.add("d-none");
      this.el.errorBox?.classList.add("d-none");
      this.viewer.setSparklesEnabled(this.sparklesEnabled);
      this.viewer.triggerCommandSparkles("LUZ_LED");
      return true;
    } catch (err) {
      this.showViewerError(err?.message || "No se pudo inicializar WebGL.");
      return false;
    }
  }

  showViewerError(message) {
    this.el.loadingBox?.classList.add("d-none");
    if (this.el.errorBox) {
      this.el.errorBox.textContent = message;
      this.el.errorBox.classList.remove("d-none");
    }
    this.log(`[WebGL] ${message}`, "error");
  }

  setViewActive(active) {
    this.isViewVisible = Boolean(active);
    if (this.isViewVisible) {
      const ok = this.ensureViewerReady();
      if (ok) {
        this.viewer.start();
        window.requestAnimationFrame(() => this.viewer?.resize());
      }
    } else {
      this.stopLocalDemoSequence();
      if (this.arbiter.getState().realArmed) {
        this.arbiter.disarmReal("Cambio de pestaña en EXCAVADORA IOT", false);
      }
      this.viewer?.stop();
    }
  }

  setChannelHealth({ apiAvailable, wsAvailable, hasSession } = {}) {
    if (typeof wsAvailable === "boolean") {
      this.wsSync.setWsConnectionState(wsAvailable);
    }
    this.arbiter.updateConnectivity({
      apiOnline: apiAvailable,
      wsOnline: wsAvailable,
      hasSession,
    });
  }

  /**
   * Notifica cuando el usuario usa cualquiera de las 4 entradas desde otras pestañas
   * para reflejar la entrada activa y la aceptación HTTP en las 3 capas.
   */
  notifyExternalDispatch({ source = "joystick", codigo = "", status = 200, latencyMs = 0, accepted = true } = {}) {
    if (source in INPUT_SOURCES) {
      this.arbiter.activeSource = source;
      this.arbiter.lastSource = source;
      if (codigo) this.arbiter.lastCommand = String(codigo).toUpperCase();
      this.renderArbiterState(this.arbiter.getState());
    }
    if (codigo) {
      this.wsSync.recordHttpAcceptance({ status, codigo, latencyMs, accepted });
    }
  }

  /**
   * Ingresa cada evento real recibido por WSS (`PlatformApp.handleWsMessage`).
   */
  recordWsEvent(payload) {
    this.wsSync.ingestWsMessage(payload);
  }

  handleValidatedWsCommand(ev) {
    // En modo REAL (o cuando viene un evento externo mientras se supervisa) animar el gemelo
    const st = this.arbiter.getState();
    if (st.mode === "REAL" || !this.isViewVisible) {
      if (ev.evento === "VELOCIDAD_ACTUALIZADA" && Number.isFinite(ev.velocidad)) {
        this.kinematics.highSpeed = ev.velocidad >= 85;
      } else if (ev.comando) {
        this.kinematics.applyCommand(ev.comando, {
          durationMs: ev.duracionMs,
          origen: ev.origen,
        });
        this.viewer?.triggerCommandSparkles(ev.comando);
        if (this.isViewVisible) this.viewer?.applyPoseNow();
      }
      if (this.el.badgeLastCmd && ev.comando) {
        setPill(this.el.badgeLastCmd, ev.comando === "DETENER" ? "err" : "pink", `WSS: ${ev.comando}`);
      }
      if (this.isViewVisible) {
        this.log(`[WSS RX] ${ev.evento} · ${ev.comando || "OK"} (${ev.origen})`, "info");
      }
    }
  }

  deactivateSafely(reason = "Desactivación segura") {
    this.stopLocalDemoSequence();
    this.kinematics.emergencyStop();
    if (this.arbiter.getState().realArmed) {
      this.arbiter.disarmReal(reason, true);
    }
    this.viewer?.applyPoseNow();
  }

  buildReferenceTables() {
    if (this.el.dimsBody) {
      this.el.dimsBody.textContent = "";
      for (const row of DIMENSIONAL_TABLE) {
        const tr = document.createElement("tr");
        const c1 = document.createElement("td"); c1.textContent = row.pieza;
        const c2 = document.createElement("td"); c2.className = "text-end fw-bold"; c2.textContent = `${row.modeloMm.toFixed(1)}`;
        const c3 = document.createElement("td"); c3.className = "text-end text-muted"; c3.textContent = row.fisicoMm === null ? "Por medir" : `${row.fisicoMm.toFixed(1)}`;
        tr.append(c1, c2, c3);
        this.el.dimsBody.appendChild(tr);
      }
    }

    if (this.el.mapList) {
      this.el.mapList.textContent = "";
      for (const item of COMMAND_KINEMATICS_MAP) {
        const row = document.createElement("button");
        row.type = "button";
        row.className = "twin-map-row";
        row.dataset.cmd = item.codigo;

        const left = document.createElement("div");
        left.className = "twin-map-left";
        const idBadge = document.createElement("span");
        idBadge.className = "twin-map-id";
        idBadge.textContent = String(item.id).padStart(2, "0");
        const codeSpan = document.createElement("span");
        codeSpan.className = "twin-map-code";
        codeSpan.textContent = item.codigo;
        left.append(idBadge, codeSpan);

        const desc = document.createElement("div");
        desc.className = "twin-map-desc";
        desc.textContent = `${item.canalEsp} · ${item.actuacion3D}`;

        row.append(left, desc);
        row.addEventListener("click", () => this.dispatchPadCommand(item.codigo));
        this.el.mapList.appendChild(row);
      }
    }
  }

  bindEvents() {
    // Vistas de cámara (3/4 + 6 ortogonales)
    this.el.camButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.twinCam;
        this.viewer?.setCameraPreset(key);
        this.el.camButtons.forEach((b) => b.classList.toggle("active", b === btn));
      });
    });

    this.el.btnZoomIn?.addEventListener("click", () => this.viewer?.zoomBy(0.84));
    this.el.btnZoomOut?.addEventListener("click", () => this.viewer?.zoomBy(1.18));

    this.el.btnPivots?.addEventListener("click", () => {
      this.pivotsVisible = !this.pivotsVisible;
      this.viewer?.setPivotHelpersVisible(this.pivotsVisible);
      this.el.btnPivots.classList.toggle("active", this.pivotsVisible);
    });

    this.el.btnSparkles?.addEventListener("click", () => {
      this.sparklesEnabled = !this.sparklesEnabled;
      this.viewer?.setSparklesEnabled(this.sparklesEnabled);
      this.el.btnSparkles.classList.toggle("active", this.sparklesEnabled);
      if (this.sparklesEnabled) this.viewer?.triggerCommandSparkles("LUZ_LED");
    });

    this.el.btnFullscreen?.addEventListener("click", () => {
      this.viewer?.toggleFullscreen(this.el.stageShell);
    });

    this.el.btnExportGlb?.addEventListener("click", async () => {
      try {
        const res = await this.viewer?.exportGlb();
        if (res) this.log(`Modelo 3D exportado: ${res.filename} (${(res.sizeBytes / 1024).toFixed(1)} KB).`, "success");
      } catch (err) {
        this.log(`Error exportando .GLB: ${err.message}`, "error");
      }
    });

    this.el.btnLoadGlb?.addEventListener("click", () => {
      if (this.el.inputGlbFile) {
        this.el.inputGlbFile.value = "";
        this.el.inputGlbFile.click();
      }
    });

    this.el.inputGlbFile?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const res = await this.viewer?.loadCustomGlb(file);
        if (res) this.log(`GLB cargado vía GLTFLoader: ${res.name} (${(res.sizeBytes / 1024).toFixed(1)} KB). Pulsa Reset para volver al 970 articulado.`, "success");
      } catch (err) {
        this.log(err.message || "Error cargando archivo .GLB", "error");
      }
    });

    this.el.btnResetPose?.addEventListener("click", () => {
      this.stopLocalDemoSequence();
      this.viewer?.clearCustomGlb();
      this.kinematics.reset();
      this.viewer?.applyPoseNow();
      this.viewer?.setCameraPreset("iso");
      this.viewer?.triggerCommandSparkles("LUZ_LED");
      this.syncSlidersFromPose();
      this.log("Pose y cámara restablecidas al origen 1:64.", "info");
    });

    // Calibración segura de velocidades con mediciones físicas
    this.el.slSpdTrack?.addEventListener("input", () => {
      const mmps = Number(this.el.slSpdTrack.value);
      this.kinematics.setSpeedCalibration({ linearTrackMps: mmps / 1000 });
      if (this.el.lblSpdTrack) this.el.lblSpdTrack.textContent = `${mmps} mm/s`;
    });
    this.el.slSpdCab?.addEventListener("input", () => {
      const degps = Number(this.el.slSpdCab.value);
      this.kinematics.setSpeedCalibration({ cabYawRadPs: (degps * Math.PI) / 180 });
      if (this.el.lblSpdCab) this.el.lblSpdCab.textContent = `${degps}°/s`;
    });
    this.el.slSpdArm?.addEventListener("input", () => {
      const pctps = Number(this.el.slSpdArm.value);
      this.kinematics.setSpeedCalibration({ armCyclePerSec: pctps / 100 });
      if (this.el.lblSpdArm) this.el.lblSpdArm.textContent = `${pctps} %/s`;
    });

    // Modos DEMO / REAL + Seguridad
    this.el.btnModeDemo?.addEventListener("click", () => {
      this.stopLocalDemoSequence();
      this.arbiter.setMode("DEMO").catch((err) => this.log(err.message, "warn"));
    });

    this.el.btnModeReal?.addEventListener("click", () => {
      this.stopLocalDemoSequence();
      this.arbiter.setMode("REAL").catch((err) => this.log(err.message, "warn"));
    });

    this.el.chkWatchdog?.addEventListener("change", (e) => {
      this.arbiter.setWatchdogConfirmed(Boolean(e.target.checked));
    });

    this.el.btnArmReal?.addEventListener("click", () => {
      try {
        const st = this.arbiter.getState();
        this.arbiter.setRealArmed(!st.realArmed);
      } catch (err) {
        this.log(err.message, "warn");
      }
    });

    this.el.btnStop?.addEventListener("click", () => {
      this.stopLocalDemoSequence();
      this.arbiter.triggerPriorityStop("Botón DETENER del Gemelo Digital");
    });

    this.el.btnDemoSeq?.addEventListener("click", () => {
      if (this.localDemoRunning) this.stopLocalDemoSequence();
      else this.runLocalDemoSequence();
    });

    // Árbitro de las 4 entradas (una activa a la vez, STOP al cambiar)
    this.el.sourceButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        const src = btn.dataset.twinSource;
        this.stopLocalDemoSequence();
        this.arbiter.selectInputSource(src).catch((err) => this.log(err.message, "warn"));
      });
    });

    // Mini-pad directo de comandos
    this.el.padButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        this.dispatchPadCommand(btn.dataset.twinCmd);
      });
    });

    this.el.btnClearLog?.addEventListener("click", () => {
      if (this.el.logList) this.el.logList.textContent = "";
    });

    // Sliders manuales de calibración articular (solo activos en modo DEMO para no desincronizar REAL)
    const degToRad = (d) => (Number(d) * Math.PI) / 180;
    const handleSlider = (fn) => () => {
      if (this.arbiter.getState().mode === "REAL") {
        this.log("Sliders manuales bloqueados en modo REAL (usa DEMO para inspección manual).", "warn");
        this.syncSlidersFromPose();
        return;
      }
      this.stopLocalDemoSequence();
      fn();
      this.viewer?.applyPoseNow();
      this.syncSlidersFromPose();
    };

    this.el.slCycle?.addEventListener("input", handleSlider(() => {
      this.kinematics.setArmProgress(Number(this.el.slCycle.value) / 100);
    }));
    this.el.slPlat?.addEventListener("input", handleSlider(() => {
      this.kinematics.setJointAngles({ yawPlataforma: degToRad(this.el.slPlat.value) });
    }));
    this.el.slBoom?.addEventListener("input", handleSlider(() => {
      this.kinematics.setJointAngles({ boomPitch: degToRad(this.el.slBoom.value) });
    }));
    this.el.slStick?.addEventListener("input", handleSlider(() => {
      this.kinematics.setJointAngles({ stickPitch: degToRad(this.el.slStick.value) });
    }));
    this.el.slBucket?.addEventListener("input", handleSlider(() => {
      this.kinematics.setJointAngles({ bucketPitch: degToRad(this.el.slBucket.value) });
    }));
  }

  bindLifecycleHooks() {
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && this.isViewVisible) {
        this.deactivateSafely("Pestaña oculta");
      }
    });

    window.addEventListener("keydown", (e) => {
      if (!this.isViewVisible) return;
      const tag = (e.target?.tagName || "").toUpperCase();
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (e.code === "Space" || e.key === "Escape") {
        e.preventDefault();
        this.stopLocalDemoSequence();
        this.arbiter.triggerPriorityStop(`Atajo ${e.key === "Escape" ? "Esc" : "Espacio"}`);
      } else if (e.key.toLowerCase() === "w") {
        this.dispatchPadCommand("ADELANTE");
      } else if (e.key.toLowerCase() === "s") {
        this.dispatchPadCommand("ATRAS");
      } else if (e.key.toLowerCase() === "a") {
        this.dispatchPadCommand("GIRAR_IZQUIERDA");
      } else if (e.key.toLowerCase() === "d") {
        this.dispatchPadCommand("GIRAR_DERECHA");
      } else if (e.key.toLowerCase() === "q") {
        this.dispatchPadCommand("MOVER_IZQUIERDA");
      } else if (e.key.toLowerCase() === "e") {
        this.dispatchPadCommand("MOVER_DERECHA");
      } else if (e.key.toLowerCase() === "r") {
        this.dispatchPadCommand("SUBIR_BRAZO");
      } else if (e.key.toLowerCase() === "f") {
        this.dispatchPadCommand("BAJAR_BRAZO");
      } else if (e.key.toLowerCase() === "l") {
        this.dispatchPadCommand("LUZ_LED");
      }
    });
  }

  async dispatchPadCommand(codigo) {
    this.stopLocalDemoSequence();
    const cmd = String(codigo || "DETENER").toUpperCase();
    const dur = cmd === "SUBIR_BRAZO" || cmd === "BAJAR_BRAZO" ? 1100 : 900;
    try {
      await this.arbiter.submitCommand({
        source: this.arbiter.getState().activeSource,
        codigo: cmd,
        durationMs: dur,
        confirmed: true,
      });
    } catch (err) {
      this.log(err.message || "Comando rechazado.", "warn");
    }
  }

  async runLocalDemoSequence() {
    if (this.arbiter.getState().mode !== "DEMO") {
      this.log("La secuencia DEMO 3D solo corre en modo DEMO local (sin escritura física).", "warn");
      return;
    }
    this.stopLocalDemoSequence();
    this.localDemoRunning = true;
    this.localDemoAbort = new AbortController();
    const signal = this.localDemoAbort.signal;

    if (this.el.btnDemoSeq) {
      this.el.btnDemoSeq.classList.add("is-running");
      this.el.btnDemoSeq.textContent = "Detener DEMO 3D";
    }
    this.log("Iniciando secuencia DEMO 3D local (0 tráfico a AWS/hardware) ✨", "success");

    try {
      for (const step of LOCAL_DEMO_STEPS) {
        if (signal.aborted || this.arbiter.getState().mode !== "DEMO") break;
        this.kinematics.applyCommand(step.codigo, {
          durationMs: step.durationMs,
          origen: step.origen || "DEMO-3D-LOCAL",
        });
        this.viewer?.triggerCommandSparkles(step.codigo);
        this.log(`[DEMO 3D] ${step.label} (${step.codigo})`, "info");

        const cancelled = await new Promise((resolve) => {
          const id = window.setTimeout(() => {
            signal.removeEventListener("abort", onAbort);
            resolve(false);
          }, step.waitMs);
          const onAbort = () => {
            window.clearTimeout(id);
            resolve(true);
          };
          signal.addEventListener("abort", onAbort, { once: true });
        });
        if (cancelled) break;
      }
    } finally {
      this.localDemoRunning = false;
      this.localDemoAbort = null;
      if (this.el.btnDemoSeq) {
        this.el.btnDemoSeq.classList.remove("is-running");
        this.el.btnDemoSeq.textContent = "DEMO 3D ✨";
      }
    }
  }

  stopLocalDemoSequence() {
    if (this.localDemoAbort) {
      this.localDemoAbort.abort();
      this.localDemoAbort = null;
    }
    this.localDemoRunning = false;
    if (this.el.btnDemoSeq) {
      this.el.btnDemoSeq.classList.remove("is-running");
      this.el.btnDemoSeq.textContent = "DEMO 3D ✨";
    }
  }

  renderArbiterState(state) {
    setPill(
      this.el.badgeMode,
      state.mode === "REAL" ? (state.realArmed ? "ok" : "warn") : "purple",
      state.mode === "REAL"
        ? (state.realArmed ? "REAL · ARMADO" : "REAL · DESARMADO")
        : "MODO: DEMO LOCAL"
    );

    if (this.el.btnModeDemo) {
      this.el.btnModeDemo.classList.toggle("active", state.mode === "DEMO");
      this.el.btnModeDemo.setAttribute("aria-pressed", String(state.mode === "DEMO"));
    }
    if (this.el.btnModeReal) {
      this.el.btnModeReal.classList.toggle("active", state.mode === "REAL");
      this.el.btnModeReal.setAttribute("aria-pressed", String(state.mode === "REAL"));
    }
    if (this.el.btnArmReal) {
      this.el.btnArmReal.disabled = state.mode !== "REAL" || (!state.realArmed && !state.canArmReal);
      this.el.btnArmReal.classList.toggle("is-armed", state.realArmed);
      this.el.btnArmReal.textContent = state.realArmed ? "Desarmar REAL" : "Habilitar REAL";
    }
    if (this.el.btnDemoSeq) {
      this.el.btnDemoSeq.disabled = state.mode !== "DEMO";
    }

    if (this.el.badgeSafetyWarn) {
      if (state.safetyWarning) {
        this.el.badgeSafetyWarn.textContent = state.safetyWarning;
        this.el.badgeSafetyWarn.classList.remove("d-none");
      } else {
        this.el.badgeSafetyWarn.classList.add("d-none");
      }
    }

    this.el.sourceButtons.forEach((btn) => {
      const active = btn.dataset.twinSource === state.activeSource;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });

    if (this.el.badgeLastCmd) {
      setPill(
        this.el.badgeLastCmd,
        state.lastCommand === "DETENER" ? "purple" : "pink",
        `Cmd: ${state.lastCommand}`
      );
    }
  }

  renderSyncLayers(snap) {
    if (this.el.httpBadge) {
      setPill(this.el.httpBadge, snap.httpAcceptance.at ? "ok" : "purple", snap.httpAcceptance.status);
    }
    if (this.el.httpDetail) {
      this.el.httpDetail.textContent = snap.httpAcceptance.detail;
    }
    if (this.el.wsBadge) {
      const tone = snap.wsConnected ? "ok" : "warn";
      setPill(this.el.wsBadge, tone, `${snap.wssBroadcast.evento}`);
    }
    if (this.el.wsDetail) {
      this.el.wsDetail.textContent = `${snap.wssBroadcast.detail} · OK:${snap.acceptedCount} / Ign:${snap.ignoredCount}`;
    }
    if (this.el.telemetryBadge) {
      setPill(
        this.el.telemetryBadge,
        snap.telemetry.hasHardwareSensors ? "ok" : "sky",
        snap.telemetry.label
      );
    }
    if (this.el.badgePoseMode) {
      setPill(
        this.el.badgePoseMode,
        snap.telemetry.hasHardwareSensors ? "ok" : "sky",
        snap.telemetry.hasHardwareSensors ? "Telemetría real" : "Pose estimada (sin sensores)"
      );
    }
  }

  renderLiveTelemetry(fps, pose) {
    if (this.el.badgeFps) {
      setPill(this.el.badgeFps, fps >= 24 ? "ok" : "warn", `${fps} FPS`);
    }
    if (this.el.valPos) {
      this.el.valPos.textContent = `${(pose.x * 1000).toFixed(0)}, ${(pose.z * 1000).toFixed(0)} mm`;
    }
    if (this.el.valCab) {
      const cabDeg = Math.round((pose.yawPlataforma * 180) / Math.PI);
      const chDeg = Math.round((pose.yawChasis * 180) / Math.PI);
      this.el.valCab.textContent = `Cab ${cabDeg}° · Ch ${chDeg}°`;
    }
    if (this.el.valBucketY) {
      this.el.valBucketY.textContent = `${(pose.fk.clearances.minBucketYM * 1000).toFixed(1)} mm`;
    }
    if (this.el.valPistons) {
      const pB = (pose.fk.pistons.boomLengthM * 1000).toFixed(0);
      const pS = (pose.fk.pistons.stickLengthM * 1000).toFixed(0);
      this.el.valPistons.textContent = `B ${pB} / S ${pS} mm`;
    }
    if (this.el.badgeLastCmd && pose.activeCommand) {
      setPill(
        this.el.badgeLastCmd,
        pose.activeCommand === "DETENER" ? "purple" : "pink",
        pose.activeCommand === "DETENER"
          ? "En espera (13 · DETENER)"
          : `${pose.activeCommand} ✨`
      );
    }
    this.syncSlidersFromPose(pose);
  }

  syncSlidersFromPose(pose = this.kinematics.getPose()) {
    const radToDeg = (r) => Math.round((r * 180) / Math.PI);
    const prog = Math.round(pose.armProgress * 100);
    if (this.el.slCycle) this.el.slCycle.value = String(prog);
    if (this.el.lblCycle) this.el.lblCycle.textContent = `${prog} %`;
    if (this.el.slPlat) this.el.slPlat.value = String(radToDeg(pose.yawPlataforma));
    if (this.el.lblPlat) this.el.lblPlat.textContent = `${radToDeg(pose.yawPlataforma)}°`;
    if (this.el.slBoom) this.el.slBoom.value = String(radToDeg(pose.boomPitch));
    if (this.el.lblBoom) this.el.lblBoom.textContent = `${radToDeg(pose.boomPitch)}°`;
    if (this.el.slStick) this.el.slStick.value = String(radToDeg(pose.stickPitch));
    if (this.el.lblStick) this.el.lblStick.textContent = `${radToDeg(pose.stickPitch)}°`;
    if (this.el.slBucket) this.el.slBucket.value = String(radToDeg(pose.bucketPitch));
    if (this.el.lblBucket) this.el.lblBucket.textContent = `${radToDeg(pose.bucketPitch)}°`;
  }

  log(message, level = "info", at = Date.now()) {
    if (!this.el.logList) return;
    const row = document.createElement("div");
    row.className = "cv-int-log-row";

    const t = document.createElement("span");
    t.className = "cv-int-log-time";
    t.textContent = `[${formatClock(at)}]`;

    const msg = document.createElement("span");
    const cls =
      level === "success" ? "cv-log-success"
      : level === "warn" ? "cv-log-warn"
      : level === "error" || level === "danger" ? "cv-log-error"
      : "";
    if (cls) msg.className = cls;
    msg.textContent = message;

    row.append(t, msg);
    this.el.logList.prepend(row);
    while (this.el.logList.children.length > 90) {
      this.el.logList.removeChild(this.el.logList.lastChild);
    }
  }
}
