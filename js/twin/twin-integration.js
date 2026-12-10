/**
 * @file twin-integration.js
 * Gemelo Digital 3D embebido en TODAS las modalidades de control de EXCAVADORA IOT
 * (`CONTROL`, `VISIÓN CV ✨`, `SENSORES 📱` y `VOZ IA 🎙️`) usando un ÚNICO panel WebGL
 * re-acoplable (cero duplicación de contextos GPU, 60 FPS en móvil y escritorio).
 *
 * CARACTERÍSTICAS:
 * - Se acopla automáticamente en la pestaña activa y dispara STOP al cambiar de entrada.
 * - Coordenadas métricas claras en cm y grados (plano numerado ±30 cm, ejes 3D X/Y/Z, estela y HUD).
 * - Banner de acción en vivo + indicadores 3D direccionales para identificar al instante qué hace.
 * - Escenario PBR pastel con reflejos de estudio, destellos de estrellas ✨ y exportación/carga .GLB.
 * - CERO inyección de HTML crudo (`innerHTML`): todo texto dinámico usa `textContent` / `createElement`.
 */

import { ExcavatorKinematics } from "./excavator-kinematics.js";
import { ExcavatorTwinViewer } from "./twin-viewer.js?v=2.1";
import { TwinWsSync } from "./twin-ws-sync.js";
import { TwinArbiter, INPUT_SOURCES } from "./twin-arbiter.js";
import { DIMENSIONAL_TABLE } from "./twin-specs.js";

const VIEW_TO_SOURCE = Object.freeze({
  control: "joystick",
  cv: "cv",
  sensores: "sensores",
  voz: "voz",
});

const ACTION_LABELS = Object.freeze({
  ADELANTE:          { icon: "⬆️", text: "AVANZANDO · Orugas hacia +X ✨", tone: "pink" },
  ATRAS:             { icon: "⬇️", text: "RETROCEDIENDO · Orugas hacia -X ✨", tone: "pink" },
  GIRAR_IZQUIERDA:   { icon: "↩️", text: "GIRANDO CABINA · Izquierda 360° ✨", tone: "purple" },
  GIRAR_DERECHA:     { icon: "↪️", text: "GIRANDO CABINA · Derecha 360° ✨", tone: "purple" },
  MOVER_IZQUIERDA:   { icon: "↖️", text: "GIRO ORUGAS · Diferencial izquierda ✨", tone: "sky" },
  MOVER_DERECHA:     { icon: "↗️", text: "GIRO ORUGAS · Diferencial derecha ✨", tone: "sky" },
  SUBIR_BRAZO:       { icon: "🦾", text: "SUBIENDO BRAZO · Elevando cucharón ✨", tone: "pink" },
  BAJAR_BRAZO:       { icon: "⬇️", text: "BAJANDO BRAZO · Excavando al suelo ✨", tone: "pink" },
  LUZ_LED:           { icon: "💡", text: "LUZ LED TECHO · Baliza actualizada ✨", tone: "warn" },
  ACTIVAR_SONIDO:    { icon: "🔊", text: "SONIDO ACTIVADO · Audio en cabina ✨", tone: "ok" },
  DESACTIVAR_SONIDO: { icon: "🔇", text: "SONIDO SILENCIADO · Modo silencioso", tone: "purple" },
  CONTROL_REMOTO:    { icon: "⚡", text: "VELOCIDAD · Alternando normal/rápido ✨", tone: "sky" },
  DETENER:           { icon: "🛑", text: "EN ESPERA · Excavadora detenida", tone: "purple" },
});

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

function formatClock(ts = Date.now()) {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function fmtSignedCm(meters) {
  const cm = (Number(meters) || 0) * 100;
  return `${cm >= 0 ? "+" : ""}${cm.toFixed(1)}`;
}

function setPill(el, tone, text) {
  if (!el) return;
  el.textContent = text;
  el.className = `twin-pill twin-pill-${tone}`;
}

export class ExcavatorTwinController {
  /**
   * @param {object} deps
   * @param {function(object): Promise<object>} deps.onSendRealCommand Enlace a PlatformApp.executeTwinCommand
   */
  constructor({ onSendRealCommand }) {
    this.onSendRealCommand = onSendRealCommand;

    this.activeView = "control";
    this.isViewVisible = false;
    this.viewer = null;
    this.pivotsVisible = false;
    this.axesVisible = true;
    this.sparklesEnabled = true;
    this.localDemoRunning = false;
    this.localDemoAbort = null;
    this._actionBannerHoldUntil = 0;
    this._lastBannerCmd = "DETENER";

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
        this.showActionBanner(codigo, isStop ? 900 : Math.max(durationMs || 950, 1100));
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

    this.slots = {
      control: document.getElementById("twin-slot-control"),
      cv: document.getElementById("twin-slot-cv"),
      sensores: document.getElementById("twin-slot-sensores"),
      voz: document.getElementById("twin-slot-voz"),
    };

    this.el = {
      dockPanel: document.getElementById("twin-live-panel"),
      stageShell: document.getElementById("twin-stage-shell"),
      viewport: document.getElementById("twin-viewport"),
      loadingBox: document.getElementById("twin-loading"),
      errorBox: document.getElementById("twin-error-box"),

      badgeFps: document.getElementById("twin-badge-fps"),
      badgePoseMode: document.getElementById("twin-badge-pose"),
      badgeSource: document.getElementById("twin-badge-source"),
      badgeMode: document.getElementById("twin-badge-mode"),
      actionBanner: document.getElementById("twin-action-banner"),
      badgeSafetyWarn: document.getElementById("twin-safety-warn"),

      // Coordenadas claras (cm y grados)
      coordChassis: document.getElementById("twin-coord-chassis"),
      coordYaw: document.getElementById("twin-coord-yaw"),
      coordTip: document.getElementById("twin-coord-tip"),
      coordAngles: document.getElementById("twin-coord-angles"),

      // Controles de cámara y visual
      camButtons: document.querySelectorAll("[data-twin-cam]"),
      btnZoomIn: document.getElementById("twin-btn-zoom-in"),
      btnZoomOut: document.getElementById("twin-btn-zoom-out"),
      btnAxes: document.getElementById("twin-btn-axes"),
      btnPivots: document.getElementById("twin-btn-pivots"),
      btnSparkles: document.getElementById("twin-btn-sparkles"),
      btnFullscreen: document.getElementById("twin-btn-fullscreen"),
      btnExportGlb: document.getElementById("twin-btn-glb"),
      btnLoadGlb: document.getElementById("twin-btn-load-glb"),
      inputGlbFile: document.getElementById("twin-glb-file"),
      btnResetPose: document.getElementById("twin-btn-reset"),

      // Modos DEMO / REAL + Seguridad
      btnModeDemo: document.getElementById("twin-mode-demo"),
      btnModeReal: document.getElementById("twin-mode-real"),
      chkWatchdog: document.getElementById("twin-chk-watchdog"),
      btnArmReal: document.getElementById("twin-btn-arm-real"),
      btnStop: document.getElementById("twin-btn-stop"),
      btnDemoSeq: document.getElementById("twin-btn-demo-seq"),

      // Panel colapsable de trazabilidad + calibración + medidas
      httpBadge: document.getElementById("twin-http-badge"),
      httpDetail: document.getElementById("twin-http-detail"),
      wsBadge: document.getElementById("twin-ws-badge"),
      wsDetail: document.getElementById("twin-ws-detail"),
      telemetryBadge: document.getElementById("twin-telemetry-badge"),
      logList: document.getElementById("twin-log-list"),
      btnClearLog: document.getElementById("twin-btn-clearlog"),

      slCycle: document.getElementById("twin-sl-cycle"),
      slPlat: document.getElementById("twin-sl-plat"),
      slBoom: document.getElementById("twin-sl-boom"),
      slStick: document.getElementById("twin-sl-stick"),
      slBucket: document.getElementById("twin-sl-bucket"),
      slSpdTrack: document.getElementById("twin-sl-spd-track"),
      slSpdCab: document.getElementById("twin-sl-spd-cab"),
      slSpdArm: document.getElementById("twin-sl-spd-arm"),
      lblCycle: document.getElementById("twin-val-cycle"),
      lblPlat: document.getElementById("twin-val-plat"),
      lblBoom: document.getElementById("twin-val-boom"),
      lblStick: document.getElementById("twin-val-stick"),
      lblBucket: document.getElementById("twin-val-bucket"),
      lblSpdTrack: document.getElementById("twin-val-spd-track"),
      lblSpdCab: document.getElementById("twin-val-spd-cab"),
      lblSpdArm: document.getElementById("twin-val-spd-arm"),
      dimsBody: document.getElementById("twin-dims-body"),
    };
  }

  init() {
    if (!this.el.viewport || !this.el.dockPanel) return;
    this.buildDimensionalTable();
    this.bindEvents();
    this.bindLifecycleHooks();
    this.renderArbiterState(this.arbiter.getState());
    this.renderSyncLayers(this.wsSync.getSnapshot());
    // Nota: WebGL se inicia cuando el usuario cierra el modal de login (activateAuthenticatedSession)
    // para evitar sobrecargar backdrop-filter sobre un canvas WebGL en renderizado por software.
    this.log("Gemelo Digital 970 TRUCK (1:64) integrado en las 4 modalidades (inicia en DEMO Local).", "info");
  }

  /**
   * Indica si el Gemelo está en modo DEMO Local (sin escritura física en CONTROL).
   */
  isDemoOnlyMode() {
    return this.arbiter.getState().mode === "DEMO";
  }

  /**
   * Indica si el modo REAL está seleccionado pero AÚN DESARMADO (bloquea envío físico hasta habilitar).
   */
  isRealControlBlocked() {
    const st = this.arbiter.getState();
    return st.mode === "REAL" && !st.realArmed;
  }

  warnRealDisarmed(codigo = "") {
    this.log(
      `Bloqueado (${codigo || "comando"}): modo REAL desarmado. Confirma Watchdog y pulsa "Armar REAL" o vuelve a DEMO Local.`,
      "warn"
    );
    if (this.el.badgeSafetyWarn) {
      this.el.badgeSafetyWarn.textContent = "Modo REAL desarmado: marca Watchdog y pulsa 'Armar REAL' antes de mover el hardware físico.";
      this.el.badgeSafetyWarn.classList.remove("d-none");
    }
  }

  /**
   * Re-acopla el ÚNICO visor 3D dentro de la pestaña de control activa
   * (`control`, `cv`, `sensores`, `voz`) y detiene suavemente si pasa a `monitoreo`/`admin`.
   */
  mountInControlView(targetView) {
    this.activeView = targetView;
    const slot = this.slots[targetView] || null;

    if (!slot) {
      this.isViewVisible = false;
      this.stopLocalDemoSequence();
      if (this.arbiter.getState().realArmed) {
        this.arbiter.disarmReal("Cambio a pestaña sin control", false);
      }
      this.viewer?.stop();
      return;
    }

    // Cambiar modalidad activa en el árbitro (STOP automático al cambiar entre las 4 entradas)
    const nextSource = VIEW_TO_SOURCE[targetView] || "joystick";
    if (this.arbiter.getState().activeSource !== nextSource) {
      this.stopLocalDemoSequence();
      this.arbiter.selectInputSource(nextSource).catch(() => {});
    }

    // Mover el mismo panel WebGL al slot correspondiente de esta pestaña
    if (this.el.dockPanel.parentElement !== slot) {
      slot.appendChild(this.el.dockPanel);
    }
    this.el.dockPanel.classList.remove("d-none");
    this.el.dockPanel.classList.toggle("is-side-compact", targetView !== "control");

    this.isViewVisible = true;
    const ok = this.ensureViewerReady();
    if (ok) {
      this.viewer.start();
      window.requestAnimationFrame(() => {
        this.viewer?.resize();
        window.setTimeout(() => this.viewer?.resize(), 90);
        window.setTimeout(() => this.viewer?.resize(), 260);
      });
    }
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
      this.viewer.setAxesVisible(this.axesVisible);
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
   * Refleja en vivo en el Gemelo 3D cualquier comando ejecutado desde cualquiera de las 4 pestañas
   * (`CONTROL`, `VISIÓN CV`, `SENSORES`, `VOZ IA`), ya sea en simulación local o en envío real.
   */
  mirrorControlCommand({
    source = "joystick",
    codigo = "DETENER",
    durationMs = 950,
    origen = "",
    httpStatus = null,
    latencyMs = 0,
    isLocal = true,
    isKeepAlive = false,
  } = {}) {
    const cleanCmd = String(codigo || "DETENER").trim().toUpperCase().replace(/\s+/g, "_");
    if (source in INPUT_SOURCES) {
      this.arbiter.activeSource = source;
      this.arbiter.lastSource = source;
      this.arbiter.lastCommand = cleanCmd;
      if (!isKeepAlive) {
        this.renderArbiterState(this.arbiter.getState());
      }
    }

    if (httpStatus !== null) {
      this.wsSync.recordHttpAcceptance({
        status: httpStatus,
        codigo: cleanCmd,
        latencyMs,
        accepted: httpStatus >= 200 && httpStatus < 300,
      });
    }

    // Asegurar que el visor 3D esté montado y corriendo cuando llega un movimiento de cualquiera de los 4 controles
    if (this.isViewVisible) {
      if (!this.viewer) this.ensureViewerReady();
      this.viewer?.start();
    }

    // Animar el Gemelo 3D de forma inmediata y confiable en los 4 controles
    // (en local, en DEMO, en CV/Sensores/Voz ya confirmados, o cuando no hay WSS en línea)
    const st = this.arbiter.getState();
    const shouldAnimate =
      isLocal ||
      source === "sensores" ||
      source === "voz" ||
      source === "cv" ||
      st.mode === "DEMO" ||
      !st.wsOnline ||
      cleanCmd === "DETENER" ||
      cleanCmd === "LUZ_LED";

    if (shouldAnimate) {
      if (cleanCmd === "DETENER" || cleanCmd === "STOP") {
        this.kinematics.emergencyStop();
      } else {
        this.kinematics.applyCommand(cleanCmd, { durationMs, origen });
      }
      this.showActionBanner(cleanCmd, cleanCmd === "DETENER" ? 0 : Math.max(durationMs || 950, 1100));
      if (!isKeepAlive) {
        this.viewer?.triggerCommandSparkles(cleanCmd);
      }
      if (this.isViewVisible) this.viewer?.applyPoseNow();
    }
  }

  recordWsEvent(payload) {
    this.wsSync.ingestWsMessage(payload);
  }

  handleValidatedWsCommand(ev) {
    const st = this.arbiter.getState();
    const orig = String(ev.origen || "").toUpperCase();
    const fromKnownChannel =
      st.mode === "REAL" ||
      orig.startsWith("DEMO") ||
      orig.startsWith("WSS") ||
      orig.startsWith("SENSORES") ||
      orig.startsWith("VOZ") ||
      orig.startsWith("CV") ||
      orig.startsWith("WEB") ||
      orig.startsWith("PRIORIDAD");

    if (fromKnownChannel) {
      if (this.isViewVisible) {
        if (!this.viewer) this.ensureViewerReady();
        this.viewer?.start();
      }
      if (ev.evento === "VELOCIDAD_ACTUALIZADA" && Number.isFinite(ev.velocidad)) {
        this.kinematics.highSpeed = ev.velocidad >= 85;
      } else if (ev.comando) {
        this.kinematics.applyCommand(ev.comando, {
          durationMs: ev.duracionMs,
          origen: ev.origen,
        });
        this.showActionBanner(ev.comando, ev.comando === "DETENER" ? 0 : Math.max(ev.duracionMs || 950, 1100));
        this.viewer?.triggerCommandSparkles(ev.comando);
        if (this.isViewVisible) this.viewer?.applyPoseNow();
      }
      if (this.isViewVisible) {
        this.log(`[WSS RX] ${ev.evento} · ${ev.comando || "OK"} (${ev.origen})`, "info");
      }
    }
  }

  showActionBanner(codigo, holdMs = 1100) {
    const cmd = String(codigo || "DETENER").trim().toUpperCase().replace(/\s+/g, "_");
    this._lastBannerCmd = cmd;
    this._actionBannerHoldUntil = cmd === "DETENER" ? 0 : Date.now() + holdMs;
    const info = ACTION_LABELS[cmd] || { icon: "🎛️", text: cmd, tone: "purple" };
    if (this.el.actionBanner) {
      this.el.actionBanner.textContent = `${info.icon} ${info.text}`;
      this.el.actionBanner.className = `twin-action-banner twin-banner-${info.tone}`;
    }
  }

  deactivateSafely(reason = "Desactivación segura") {
    this.stopLocalDemoSequence();
    this.kinematics.emergencyStop();
    this.showActionBanner("DETENER", 0);
    if (this.arbiter.getState().realArmed) {
      this.arbiter.disarmReal(reason, true);
    }
    this.viewer?.applyPoseNow();
  }

  buildDimensionalTable() {
    if (!this.el.dimsBody) return;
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

  bindEvents() {
    this.el.camButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.twinCam;
        this.viewer?.setCameraPreset(key);
        this.el.camButtons.forEach((b) => b.classList.toggle("active", b === btn));
      });
    });

    this.el.btnZoomIn?.addEventListener("click", () => this.viewer?.zoomBy(0.84));
    this.el.btnZoomOut?.addEventListener("click", () => this.viewer?.zoomBy(1.18));

    this.el.btnAxes?.addEventListener("click", () => {
      this.axesVisible = !this.axesVisible;
      this.viewer?.setAxesVisible(this.axesVisible);
      this.el.btnAxes.classList.toggle("active", this.axesVisible);
    });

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
        if (res) this.log(`Exportado: ${res.filename} (${(res.sizeBytes / 1024).toFixed(1)} KB).`, "success");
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
        if (res) this.log(`GLB cargado (${res.name}). Pulsa Reset para volver al 970 articulado.`, "success");
      } catch (err) {
        this.log(err.message || "Error cargando .GLB", "error");
      }
    });

    this.el.btnResetPose?.addEventListener("click", () => {
      this.stopLocalDemoSequence();
      this.viewer?.clearCustomGlb();
      this.viewer?.clearTrail();
      this.kinematics.reset();
      this.showActionBanner("DETENER", 0);
      this.viewer?.applyPoseNow();
      this.viewer?.setCameraPreset("iso");
      this.viewer?.triggerCommandSparkles("LUZ_LED");
      this.syncSlidersFromPose();
      this.log("Pose, estela y cámara restablecidas al origen (0, 0).", "info");
    });

    this.el.btnModeDemo?.addEventListener("click", () => {
      this.stopLocalDemoSequence();
      this.arbiter.setMode("DEMO").catch((err) => this.log(err.message, "warn"));
    });

    this.el.btnModeReal?.addEventListener("click", async () => {
      this.stopLocalDemoSequence();
      try {
        await this.arbiter.setMode("REAL");
        const st = this.arbiter.getState();
        if (st.apiOnline && st.wsOnline && st.hasSession && !st.realArmed) {
          this.arbiter.setWatchdogConfirmed(true);
          if (this.el.chkWatchdog) this.el.chkWatchdog.checked = true;
          this.arbiter.setRealArmed(true);
        }
      } catch (err) {
        this.log(err.message, "warn");
      }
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
        if (this.el.badgeSafetyWarn) {
          this.el.badgeSafetyWarn.textContent = err.message;
          this.el.badgeSafetyWarn.classList.remove("d-none");
        }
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

    this.el.btnClearLog?.addEventListener("click", () => {
      if (this.el.logList) this.el.logList.textContent = "";
    });

    // Sliders de inspección manual y calibración segura de velocidades
    const degToRad = (d) => (Number(d) * Math.PI) / 180;
    const handleJointSlider = (fn) => () => {
      if (this.arbiter.getState().mode === "REAL") {
        this.syncSlidersFromPose();
        return;
      }
      this.stopLocalDemoSequence();
      fn();
      this.viewer?.applyPoseNow();
      this.syncSlidersFromPose();
    };

    this.el.slCycle?.addEventListener("input", handleJointSlider(() => {
      this.kinematics.setArmProgress(Number(this.el.slCycle.value) / 100);
    }));
    this.el.slPlat?.addEventListener("input", handleJointSlider(() => {
      this.kinematics.setJointAngles({ yawPlataforma: degToRad(this.el.slPlat.value) });
    }));
    this.el.slBoom?.addEventListener("input", handleJointSlider(() => {
      this.kinematics.setJointAngles({ boomPitch: degToRad(this.el.slBoom.value) });
    }));
    this.el.slStick?.addEventListener("input", handleJointSlider(() => {
      this.kinematics.setJointAngles({ stickPitch: degToRad(this.el.slStick.value) });
    }));
    this.el.slBucket?.addEventListener("input", handleJointSlider(() => {
      this.kinematics.setJointAngles({ bucketPitch: degToRad(this.el.slBucket.value) });
    }));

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
  }

  bindLifecycleHooks() {
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && this.isViewVisible) {
        this.deactivateSafely("Pestaña oculta");
      }
    });
  }

  async runLocalDemoSequence() {
    if (this.arbiter.getState().mode !== "DEMO") {
      this.log("Cambia a DEMO Local para correr la coreografía 3D sin hardware.", "warn");
      return;
    }
    this.stopLocalDemoSequence();
    this.localDemoRunning = true;
    this.localDemoAbort = new AbortController();
    const signal = this.localDemoAbort.signal;

    if (this.el.btnDemoSeq) {
      this.el.btnDemoSeq.classList.add("is-running");
      this.el.btnDemoSeq.textContent = "Parar DEMO";
    }
    this.log("Coreografía DEMO 3D local iniciada (0 tráfico a AWS) ✨", "success");

    try {
      for (const step of LOCAL_DEMO_STEPS) {
        if (signal.aborted || this.arbiter.getState().mode !== "DEMO") break;
        this.kinematics.applyCommand(step.codigo, {
          durationMs: step.durationMs,
          origen: step.origen || "DEMO-3D-LOCAL",
        });
        this.showActionBanner(step.codigo, step.waitMs);
        this.viewer?.triggerCommandSparkles(step.codigo);
        this.log(`[DEMO 3D] ${step.label}`, "info");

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
        : "DEMO Local"
    );

    if (this.el.badgeSource) {
      setPill(this.el.badgeSource, "pink", `Entrada: ${state.activeSourceLabel}`);
    }

    if (this.el.btnModeDemo) {
      this.el.btnModeDemo.classList.toggle("active", state.mode === "DEMO");
      this.el.btnModeDemo.setAttribute("aria-pressed", String(state.mode === "DEMO"));
    }
    if (this.el.btnModeReal) {
      this.el.btnModeReal.classList.toggle("active", state.mode === "REAL");
      this.el.btnModeReal.setAttribute("aria-pressed", String(state.mode === "REAL"));
    }
    if (this.el.btnArmReal) {
      this.el.btnArmReal.disabled = state.mode !== "REAL";
      this.el.btnArmReal.classList.toggle("is-armed", state.realArmed);
      this.el.btnArmReal.textContent = state.realArmed ? "Desarmar" : "Armar REAL";
    }
    if (this.el.btnDemoSeq) {
      this.el.btnDemoSeq.disabled = state.mode !== "DEMO";
    }

    if (this.el.badgeSafetyWarn) {
      let warnMsg = state.safetyWarning || "";
      if (!warnMsg && state.mode === "REAL" && !state.realArmed) {
        if (!state.apiOnline || !state.wsOnline) {
          warnMsg = "REAL desarmado: esperando conexión de API AWS y WSS en verde.";
        } else if (!state.watchdogConfirmed) {
          warnMsg = "REAL desarmado: marca primero la casilla 'Watchdog' y pulsa 'Armar REAL'.";
        } else {
          warnMsg = "REAL listo para habilitar: pulsa 'Armar REAL' para mover la excavadora física.";
        }
      }
      if (warnMsg) {
        this.el.badgeSafetyWarn.textContent = warnMsg;
        this.el.badgeSafetyWarn.classList.remove("d-none");
      } else {
        this.el.badgeSafetyWarn.classList.add("d-none");
      }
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
      setPill(this.el.wsBadge, snap.wsConnected ? "ok" : "warn", snap.wssBroadcast.evento);
    }
    if (this.el.wsDetail) {
      this.el.wsDetail.textContent = `${snap.wssBroadcast.detail} · OK:${snap.acceptedCount} / Ign:${snap.ignoredCount}`;
    }
    if (this.el.telemetryBadge) {
      setPill(this.el.telemetryBadge, snap.telemetry.hasHardwareSensors ? "ok" : "sky", snap.telemetry.label);
    }
    if (this.el.badgePoseMode) {
      setPill(
        this.el.badgePoseMode,
        snap.telemetry.hasHardwareSensors ? "ok" : "sky",
        snap.telemetry.hasHardwareSensors ? "Telemetría real" : "Pose estimada"
      );
    }
  }

  renderLiveTelemetry(fps, pose) {
    if (this.el.badgeFps) {
      setPill(this.el.badgeFps, fps >= 24 ? "ok" : "warn", `${fps} FPS`);
    }

    // Coordenadas súper legibles en cm y grados
    if (this.el.coordChassis) {
      this.el.coordChassis.textContent = `X ${fmtSignedCm(pose.x)} cm · Z ${fmtSignedCm(pose.z)} cm`;
    }
    if (this.el.coordYaw) {
      const chDeg = Math.round((pose.yawChasis * 180) / Math.PI);
      const cabDeg = Math.round((pose.yawPlataforma * 180) / Math.PI);
      this.el.coordYaw.textContent = `Chasis ${chDeg}° · Cabina ${cabDeg}°`;
    }
    if (this.el.coordTip) {
      const tip = pose.fk.pivots.teeth;
      this.el.coordTip.textContent = `X ${fmtSignedCm(tip.x)} · Y ${(tip.y * 100).toFixed(1)} · Z ${fmtSignedCm(tip.z)} cm`;
    }
    if (this.el.coordAngles) {
      const b = Math.round((pose.boomPitch * 180) / Math.PI);
      const s = Math.round((pose.stickPitch * 180) / Math.PI);
      const k = Math.round((pose.bucketPitch * 180) / Math.PI);
      this.el.coordAngles.textContent = `B ${b}° · S ${s}° · Pala ${k}°`;
    }

    // Si terminó el movimiento activo, actualizar el banner a "EN ESPERA" cuando venza el hold breve
    if (pose.activeCommand !== "DETENER") {
      if (this._lastBannerCmd !== pose.activeCommand) {
        this.showActionBanner(pose.activeCommand, 900);
      }
    } else if (Date.now() > this._actionBannerHoldUntil && this._lastBannerCmd !== "DETENER") {
      this.showActionBanner("DETENER", 0);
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
    while (this.el.logList.children.length > 80) {
      this.el.logList.removeChild(this.el.logList.lastChild);
    }
  }
}
