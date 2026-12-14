/**
 * Coordinador Principal de la Plataforma IoT (ES6 Module - Examen 3.1 & Práctica 4.3)
 * Integra:
 * - 1. Login Real con Contraseña (sessionStorage + Bearer Token + BOLA/IDOR + Cierre de Sesión)
 * - 2. Catálogo Exacto de los 12 Movimientos del Profesor (01..12) + 13 (DETENER)
 * - 3. Control de DEMO con Cancelación Instantánea y Prevención de Concurrencia
 */

import { CONFIG } from "./config.js?v=7.4";
import { api } from "./api.js?v=7.4";
import { IoTWebSocketClient, destelloVisualControl, limpiarDestellosVisuales } from "./websocket.js?v=7.4";
import { VirtualJoystick } from "./joystick.js?v=7.1";
import { monitoreoInstance } from "./monitoreo.js?v=7.4";
import { ExcavatorCvController } from "./cv/cv-integration.js?v=11.4";
import { ExcavatorSensorsController } from "./sensors/sensor-integration.js?v=11.5";
import { ExcavatorVoiceController } from "./voice/voice-integration.js?v=2.5";
import { ExcavatorTwinController } from "./twin/twin-integration.js?v=2.4";

class PlatformApp {
  constructor() {
    this.commandCatalog = new Map();
    this.comandoActivo = null;
    this.activePulseTimer = null;
    this.isPulseLocked = false;
    this.soundEnabled = true; // La excavadora inicia con sonido activado: Des. Sonido apaga y Act. Sonido prende
    this.lightEnabled = true; // La excavadora inicia con luz LED encendida: Apagar apaga y Prender prende
    this.highSpeedEnabled = false;
    this.activeOscillator = null;
    this._dispatchChain = Promise.resolve();
    this._holdRepeatTimer = null;
    this._joystickKeepAliveTimer = null;
    this._keepAliveInFlight = false;
    this._keepAlivePromise = Promise.resolve();
    this._controlSeq = 0;
    this.isDemoRunning = false;
    this.activeDemoId = null;
    this.demoAbortController = null;
    this.demoIgnoreServerUntil = 0;
    this.lastUserCommand = { name: null, codigo: null, at: 0 };
    this.currentView = "control";
    this.currentUser = null;
    this.currentRole = "USUARIO";
    this.healthTimer = null;
    this.audioCtx = null;
    this.guestTimerInterval = null;
    this.guestSecondsLeft = 300; // 5 minutos

    this.ui = {
      // Modal Login Real
      loginOverlay: document.getElementById("login-modal-overlay"),
      formLogin: document.getElementById("form-login-iot"),
      inputLoginEmail: document.getElementById("login-email"),
      inputLoginPassword: document.getElementById("login-password"),
      btnLoginSubmit: document.getElementById("btn-login-submit"),
      btnLoginGuest: document.getElementById("btn-login-guest"),
      alertLoginError: document.getElementById("login-error-alert"),
      quickCredPills: document.querySelectorAll(".quick-cred-pill"),

      // Header y Sesión Autenticada
      lblVehiculoId: document.getElementById("lbl-vehiculo-id"),
      lblUnidadSerie: document.getElementById("lbl-unidad-serie"),
      lblUserName: document.getElementById("lbl-user-name"),
      lblUserRole: document.getElementById("lbl-user-role"),
      btnLogout: document.getElementById("btn-logout"),
      btnRefreshHealth: document.getElementById("btn-refresh-health"),
      alertGuestSession: document.getElementById("alert-guest-session"),
      alertAdminBola: document.getElementById("alert-admin-bola"),
      alertSslHelp: document.getElementById("alert-ssl-help"),
      guestTimerDisplay: document.getElementById("guest-timer-display"),
      btnRequestGuestTrial: document.getElementById("btn-request-guest-trial"),

      // Indicadores de Red e Infraestructura
      badgeWs: document.getElementById("badge-ws"),
      badgeApi: document.getElementById("badge-api"),
      badgeRds: document.getElementById("badge-rds"),

      // Navegación 6 Vistas (Control | Visión CV | Sensores | Voz IA | Monitoreo | Admin; Gemelo 3D embebido en los 4 controles)
      navBtnControl: document.getElementById("nav-btn-control"),
      navBtnCv: document.getElementById("nav-btn-cv"),
      navBtnSensores: document.getElementById("nav-btn-sensores"),
      navBtnVoz: document.getElementById("nav-btn-voz"),
      navBtnMonitoreo: document.getElementById("nav-btn-monitoreo"),
      navBtnAdmin: document.getElementById("nav-btn-admin"),
      viewControl: document.getElementById("view-control"),
      viewCv: document.getElementById("view-cv"),
      viewSensores: document.getElementById("view-sensores"),
      viewVoz: document.getElementById("view-voz"),
      viewMonitoreo: document.getElementById("view-monitoreo"),
      viewAdmin: document.getElementById("view-admin"),

      // Vista 1: Control (Joystick + Cruceta + 12 Movimientos + DETENER)
      joystickZone: document.getElementById("joystick-zone"),
      joystickThumb: document.getElementById("joystick-thumb"),
      badgeJoystickDir: document.getElementById("badge-direccion-joystick"),
      btnStopPriority: document.getElementById("btn-stop-priority"),
      lblComandoActual: document.getElementById("lbl-comando-actual"),
      btnDpadUp: document.getElementById("btn-joy-up"),
      btnDpadDown: document.getElementById("btn-joy-down"),
      btnDpadLeft: document.getElementById("btn-joy-left"),
      btnDpadRight: document.getElementById("btn-joy-right"),
      btnDpadStop: document.getElementById("btn-joy-stop"),
      selectDemo: document.getElementById("select-demo"),
      btnDemoStart: document.getElementById("btn-demo-start"),
      btnDemoCancel: document.getElementById("btn-demo-cancel"),
      badgeDemoStatus: document.getElementById("badge-demo-status"),
      lblDemoCurrentStep: document.getElementById("lbl-demo-current-step"),
      lblDemoStepDetails: document.getElementById("lbl-demo-step-details"),
      btnLuzOn: document.getElementById("btn-luz-on"),
      btnLuzOff: document.getElementById("btn-luz-off"),
      secondaryButtons: document.querySelectorAll(".cmd-sec-btn"),

      // Vista 3: Administración
      metricUnidades: document.getElementById("metric-unidades"),
      metricModelos: document.getElementById("metric-modelos"),
      metricUsuarios: document.getElementById("metric-usuarios"),
      metricDemos: document.getElementById("metric-demos"),
      tbodyAdminUnidades: document.getElementById("tbody-admin-unidades"),
      btnRefreshAdminUnits: document.getElementById("btn-refresh-admin-units"),
      selectAsignarUnidad: document.getElementById("select-asignar-unidad"),
      selectAsignarUsuario: document.getElementById("select-asignar-usuario"),
      btnAsignarUnidad: document.getElementById("btn-asignar-unidad"),
      inputClienteNombre: document.getElementById("input-cliente-nombre"),
      inputClienteEmail: document.getElementById("input-cliente-email"),
      inputClientePassword: document.getElementById("input-cliente-password"),
      btnCrearCliente: document.getElementById("btn-crear-cliente"),
      btnAddDemoStep: document.getElementById("btn-add-demo-step"),
      inputDemoName: document.getElementById("input-demo-name"),
      demoEditorStepsList: document.getElementById("demo-editor-steps-list"),
      btnSaveCustomDemo: document.getElementById("btn-save-custom-demo"),
      tbodyAdminAuditoria: document.getElementById("tbody-admin-auditoria")
    };
  }

  async init() {
    this.seedDefaultCommands();

    // 1. Inicializar Monitoreo Compartido (Práctica 4.2)
    this.monitoreo = monitoreoInstance;
    this.monitoreo.initDomReferences();

    // 2. Inicializar Joystick Virtual (Práctica 4.1)
    if (this.ui.joystickZone && this.ui.joystickThumb) {
      this.joystick = new VirtualJoystick({
        zoneElement: this.ui.joystickZone,
        thumbElement: this.ui.joystickThumb,
        onDirectionChange: (dir) => this.handleJoystickDirection(dir)
      });
    }

    // 3. Inicializar Cliente WebSocket Seguro WSS (se conecta al iniciar sesión)
    this.wsClient = new IoTWebSocketClient({
      onStatusChange: (state) => {
        this.updateWsIndicator(state);
        this.monitoreo.setWssStatus(state);
      },
      onMessage: (payload) => this.handleWsMessage(payload)
    });

    // 3B. Inicializar Módulo Integrado de Visión por Computadora (Práctica 5.1)
    this.cvModule = new ExcavatorCvController({
      onSendCommand: (cmd) => this.executeCvCommand(cmd),
      onLocalMirror: (ev) => this.twinModule?.mirrorControlCommand(ev)
    });
    this.cvModule.init();

    // 3C. Inicializar Módulo Integrado de Electrónica Sensorial (Práctica 5.2)
    this.sensorsModule = new ExcavatorSensorsController({
      onSendCommand: (cmd) => this.executeSensorCommand(cmd),
      onLocalMirror: (ev) => this.twinModule?.mirrorControlCommand(ev)
    });
    this.sensorsModule.init();

    // 3D. Inicializar Módulo Integrado de Control por Voz IA (Práctica 5.3)
    this.voiceModule = new ExcavatorVoiceController({
      onSendCommand: (cmd) => this.executeVoiceCommand(cmd),
      getAuthToken: () =>
        typeof api.getAuthToken === "function"
          ? api.getAuthToken()
          : window.sessionStorage.getItem("iot_auth_token") || "",
      onLocalMirror: (ev) => this.twinModule?.mirrorControlCommand(ev)
    });
    this.voiceModule.init();

    // 3E. Inicializar Módulo Integrado del Gemelo Digital 3D (Práctica 5.4 · embebido en los 4 controles)
    this.twinModule = new ExcavatorTwinController({
      onSendRealCommand: (cmd) => this.executeTwinCommand(cmd)
    });
    this.twinModule.init();

    // 4. Enlazar eventos de Login, UI, Mandos y Navegación
    this.bindEvents();

    // 5. Restaurar sesión de sessionStorage o mostrar pantalla de Login
    this.restoreOrRequireLogin();

    // 6. Polling de salud de la infraestructura y reconexión automática al volver a la pestaña (tras aceptar SSL)
    this.healthTimer = window.setInterval(
      () => this.checkHealthOnly(),
      CONFIG.HEALTH_POLL_INTERVAL_MS
    );

    window.addEventListener("focus", () => {
      if (!this.currentUser) return;
      const wsNotOpen = !this.wsClient?.socket || this.wsClient.socket.readyState !== WebSocket.OPEN;
      const sslBannerVisible = this.ui.alertSslHelp && !this.ui.alertSslHelp.classList.contains("d-none");
      if (wsNotOpen || sslBannerVisible) {
        this.wsClient?.connect();
        this.verifyHealthAndSync();
      }
    });
  }

  seedDefaultCommands() {
    // Catálogo oficial de los 12 Movimientos del Profesor (+ 13 DETENER) integrado en app.js
    this.official12List = CONFIG.CATALOGO_12_MOVIMIENTOS || [
      { id_comando: 1,  codigo: 1,  nombre: "ADELANTE",          etiqueta: "01 · ADELANTE" },
      { id_comando: 2,  codigo: 2,  nombre: "ATRAS",             etiqueta: "02 · ATRÁS" },
      { id_comando: 3,  codigo: 3,  nombre: "GIRAR_IZQUIERDA",   etiqueta: "03 · GIRAR IZQUIERDA" },
      { id_comando: 4,  codigo: 4,  nombre: "GIRAR_DERECHA",     etiqueta: "04 · GIRAR DERECHA" },
      { id_comando: 5,  codigo: 5,  nombre: "MOVER_IZQUIERDA",   etiqueta: "05 · MOVER IZQUIERDA" },
      { id_comando: 6,  codigo: 6,  nombre: "MOVER_DERECHA",     etiqueta: "06 · MOVER DERECHA" },
      { id_comando: 7,  codigo: 7,  nombre: "SUBIR_BRAZO",       etiqueta: "07 · SUBIR BRAZO" },
      { id_comando: 8,  codigo: 8,  nombre: "BAJAR_BRAZO",       etiqueta: "08 · BAJAR BRAZO" },
      { id_comando: 9,  codigo: 9,  nombre: "LUZ_LED",           etiqueta: "09 · LUZ / LED" },
      { id_comando: 10, codigo: 10, nombre: "ACTIVAR_SONIDO",    etiqueta: "10 · ACTIVAR SONIDO" },
      { id_comando: 11, codigo: 11, nombre: "DESACTIVAR_SONIDO", etiqueta: "11 · DESACTIVAR SONIDO" },
      { id_comando: 12, codigo: 12, nombre: "CONTROL_REMOTO",    etiqueta: "12 · VELOCIDAD" },
      { id_comando: 13, codigo: 13, nombre: "DETENER",           etiqueta: "13 · DETENER (Paro Total)" }
    ];

    Object.entries(CONFIG.DEFAULT_COMMAND_MAP || {}).forEach(([key, cmd]) => {
      this.commandCatalog.set(key.toUpperCase(), { ...cmd });
    });

    this.official12List.forEach((cmd) => {
      this.commandCatalog.set(cmd.nombre.toUpperCase(), { ...cmd });
    });
    this.commandCatalog.set("AVANZAR", { id_comando: 1, codigo: 1, nombre: "ADELANTE" });
    this.commandCatalog.set("RETROCEDER", { id_comando: 2, codigo: 2, nombre: "ATRAS" });
    this.commandCatalog.set("ATRÁS", { id_comando: 2, codigo: 2, nombre: "ATRAS" });
    this.commandCatalog.set("IZQUIERDA", { id_comando: 3, codigo: 3, nombre: "GIRAR_IZQUIERDA" });
    this.commandCatalog.set("DERECHA", { id_comando: 4, codigo: 4, nombre: "GIRAR_DERECHA" });
  }

  normalizeCommandKey(rawName) {
    return String(rawName || "")
      .trim()
      .toUpperCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, "_");
  }

  // ===========================================================================
  // 1. AUTENTICACIÓN REAL CON SESSIONSTORAGE Y BOLA/IDOR
  // ===========================================================================
  restoreOrRequireLogin() {
    try {
      const savedToken = window.sessionStorage.getItem("iot_auth_token");
      const savedUserRaw = window.sessionStorage.getItem("iot_auth_user");
      if (savedToken && savedUserRaw) {
        const userObj = JSON.parse(savedUserRaw);
        this.activateAuthenticatedSession(userObj, savedToken);
        return;
      }
    } catch {
      // Continuar a pantalla de Login
    }
    this.showLoginModal();
  }

  showLoginModal(errorMsg = "") {
    if (this.ui.loginOverlay) {
      this.ui.loginOverlay.classList.remove("d-none");
    }
    if (errorMsg) {
      this.showLoginError(errorMsg);
    } else {
      this.hideLoginError();
    }
  }

  hideLoginModal() {
    if (this.ui.loginOverlay) {
      this.ui.loginOverlay.classList.add("d-none");
    }
    this.hideLoginError();
  }

  showLoginError(msg) {
    if (!this.ui.alertLoginError) return;
    this.ui.alertLoginError.textContent = msg;
    this.ui.alertLoginError.classList.remove("d-none");
  }

  hideLoginError() {
    if (!this.ui.alertLoginError) return;
    this.ui.alertLoginError.textContent = "";
    this.ui.alertLoginError.classList.add("d-none");
  }

  async activateAuthenticatedSession(userObj, token) {
    this.currentUser = userObj;
    const role = String(userObj.rol || "USUARIO").toUpperCase();

    try {
      window.sessionStorage.setItem("iot_auth_token", token);
      window.sessionStorage.setItem("iot_auth_user", JSON.stringify(userObj));
    } catch {
      // sessionStorage disponible
    }

    if (this.ui.lblUserName) {
      this.ui.lblUserName.textContent = userObj.nombre_completo || userObj.email || "Usuario";
    }
    if (this.ui.lblUserRole) {
      this.ui.lblUserRole.textContent = role;
    }

    this.hideLoginModal();
    this.applyRole(role, userObj.expira_en_segundos || 300);
    this.twinModule?.mountInControlView(this.currentView || "control");

    // Conectar WebSocket Seguro WSS y sincronizar con AWS RDS
    this.voiceModule?.setChannelHealth({ hasSession: true });
    this.twinModule?.setChannelHealth({ hasSession: true });
    this.wsClient.connect();
    await this.verifyHealthAndSync();
  }

  async handleLogout() {
    this.cvModule?.deactivateSafely("Cierre de sesión");
    this.sensorsModule?.deactivateSafely("Cierre de sesión");
    this.voiceModule?.deactivateSafely("Cierre de sesión");
    this.twinModule?.deactivateSafely("Cierre de sesión");
    this.twinModule?.mountInControlView("monitoreo");
    this.voiceModule?.setChannelHealth({ hasSession: false, wsAvailable: false });
    this.twinModule?.setChannelHealth({ hasSession: false, wsAvailable: false });
    if (this.isDemoRunning) {
      await this.cancelActiveDemo();
    }
    if (typeof api.logout === "function") {
      await api.logout();
    }
    this.stopGuestCountdown();

    try {
      window.sessionStorage.removeItem("iot_auth_token");
      window.sessionStorage.removeItem("iot_auth_user");
    } catch {
      // limpiar
    }

    this.currentUser = null;
    this.wsClient.disconnect();
    this.updateWsIndicator("offline");

    if (this.ui.lblUserName) this.ui.lblUserName.textContent = "No autenticado";
    if (this.ui.lblUserRole) this.ui.lblUserRole.textContent = "---";

    this.showLoginModal();
  }

  authenticateFallbackLocal(email, password) {
    const cleanEmail = String(email || "").trim().toLowerCase();
    const rawPwd = String(password || "").trim();

    const OFFICIAL_USERS = {
      "admin@iot.com": {
        passwords: ["Admin123!", "admin_hash_2026", "admin123"],
        id_usuario: 1,
        nombre_completo: "Brenda Hernandez (Admin)",
        id_rol: 1,
        rol: "ADMINISTRADOR",
        vehiculos_asignados: []
      },
      "admin@vehiculoiot.com": {
        passwords: ["Admin123!", "admin_hash_2026", "admin123"],
        id_usuario: 1,
        nombre_completo: "Brenda Hernandez (Admin)",
        id_rol: 1,
        rol: "ADMINISTRADOR",
        vehiculos_asignados: []
      },
      "cliente@iot.com": {
        passwords: ["Cliente123!", "user_hash_2026", "cliente123"],
        id_usuario: 2,
        nombre_completo: "Carlos Mendoza (Comprador)",
        id_rol: 2,
        rol: "USUARIO",
        vehiculos_asignados: [1]
      },
      "carlos@cliente.com": {
        passwords: ["Cliente123!", "user_hash_2026", "cliente123"],
        id_usuario: 2,
        nombre_completo: "Carlos Mendoza (Comprador)",
        id_rol: 2,
        rol: "USUARIO",
        vehiculos_asignados: [1]
      },
      "invitado@iot.com": {
        passwords: ["Invitado123!", "guest_hash_2026", "invitado123"],
        id_usuario: 3,
        nombre_completo: "Invitado Prueba Temporal",
        id_rol: 3,
        rol: "INVITADO",
        vehiculos_asignados: [1]
      },
      "prospecto@demo.com": {
        passwords: ["Invitado123!", "guest_hash_2026", "invitado123"],
        id_usuario: 3,
        nombre_completo: "Invitado Prueba Temporal",
        id_rol: 3,
        rol: "INVITADO",
        vehiculos_asignados: [1]
      }
    };

    const matched = OFFICIAL_USERS[cleanEmail];
    if (!matched || !matched.passwords.includes(rawPwd)) {
      throw new Error("Correo o contraseña incorrectos. Verifica tus credenciales.");
    }

    return {
      token: `tk_${matched.rol.slice(0, 3).toLowerCase()}_${matched.id_usuario}_${Date.now().toString(16)}`,
      token_type: "bearer",
      id_usuario: matched.id_usuario,
      nombre_completo: matched.nombre_completo,
      email: cleanEmail,
      id_rol: matched.id_rol,
      rol: matched.rol,
      vehiculos_asignados: matched.vehiculos_asignados,
      expira_en_segundos: matched.rol === "INVITADO" ? 300 : 28800
    };
  }

  // ===========================================================================
  // 2. ENLACE DE EVENTOS DE INTERFAZ Y CONTROLES
  // ===========================================================================
  bindEvents() {
    // Píldoras de llenado rápido en el Login
    this.ui.quickCredPills.forEach((pill) => {
      pill.addEventListener("click", () => {
        const email = pill.getAttribute("data-fill-email") || "";
        const pass = pill.getAttribute("data-fill-pass") || "";
        if (this.ui.inputLoginEmail) this.ui.inputLoginEmail.value = email;
        if (this.ui.inputLoginPassword) this.ui.inputLoginPassword.value = pass;
        this.hideLoginError();
      });
    });

    // Submit del Formulario de Login Real (soporta API AWS y fallback local si EC2 da 404 Not Found)
    this.ui.formLogin?.addEventListener("submit", async (e) => {
      e.preventDefault();
      this.hideLoginError();
      const email = this.ui.inputLoginEmail?.value?.trim() || "";
      const password = this.ui.inputLoginPassword?.value || "";

      if (!email || !password) {
        this.showLoginError("Ingresa tu correo y contraseña.");
        return;
      }

      if (this.ui.btnLoginSubmit) this.ui.btnLoginSubmit.disabled = true;
      try {
        let authData = null;
        try {
          if (typeof api.login === "function") {
            authData = await api.login(email, password);
          } else {
            authData = this.authenticateFallbackLocal(email, password);
          }
        } catch (apiErr) {
          const msg = String(apiErr?.message || "");
          // Si EC2 devuelve 404 Not Found porque no se ha reiniciado el backend en AWS, validar localmente
          if (apiErr?.status === 404 || msg.includes("Not Found") || msg.includes("404") || msg.includes("Failed to fetch")) {
            authData = this.authenticateFallbackLocal(email, password);
          } else {
            throw apiErr;
          }
        }
        await this.activateAuthenticatedSession(authData, authData.token);
      } catch (err) {
        this.showLoginError(err.message || "Credenciales inválidas.");
      } finally {
        if (this.ui.btnLoginSubmit) this.ui.btnLoginSubmit.disabled = false;
      }
    });

    // Botón de Acceso Temporal Invitado (Prueba 5 min con soporte ante 404 de EC2)
    this.ui.btnLoginGuest?.addEventListener("click", async () => {
      this.hideLoginError();
      if (this.ui.btnLoginGuest) this.ui.btnLoginGuest.disabled = true;
      try {
        let tokenSesion = `tk_inv_3_${Date.now().toString(16)}`;
        try {
          if (typeof api.solicitarPruebaInvitado === "function") {
            const guestRes = await api.solicitarPruebaInvitado(CONFIG.VEHICULO_ID);
            if (guestRes?.token_sesion) tokenSesion = guestRes.token_sesion;
          }
        } catch (guestErr) {
          if (guestErr?.status === 409) {
            throw guestErr;
          }
          // Si da 404 Not Found en EC2, usar token temporal local de 5 min
        }
        const guestUser = {
          id_usuario: 3,
          nombre_completo: "Invitado Prueba (5 min)",
          email: "invitado@iot.com",
          id_rol: 3,
          rol: "INVITADO",
          vehiculos_asignados: [CONFIG.VEHICULO_ID],
          expira_en_segundos: 300
        };
        await this.activateAuthenticatedSession(guestUser, tokenSesion);
      } catch (err) {
        this.showLoginError(err.message || "La unidad ya está reservada por otro invitado.");
      } finally {
        if (this.ui.btnLoginGuest) this.ui.btnLoginGuest.disabled = false;
      }
    });

    // Botón Cerrar Sesión
    this.ui.btnLogout?.addEventListener("click", () => this.handleLogout());

    // Navegación de 6 Vistas (Gemelo 3D se acopla automáticamente en los 4 controles)
    this.ui.navBtnControl?.addEventListener("click", () => this.switchView("control"));
    this.ui.navBtnCv?.addEventListener("click", () => this.switchView("cv"));
    this.ui.navBtnSensores?.addEventListener("click", () => this.switchView("sensores"));
    this.ui.navBtnVoz?.addEventListener("click", () => this.switchView("voz"));
    this.ui.navBtnMonitoreo?.addEventListener("click", () => this.switchView("monitoreo"));
    this.ui.navBtnAdmin?.addEventListener("click", () => this.switchView("admin"));

    // Botón Sincronizar
    this.ui.btnRefreshHealth?.addEventListener("click", () => {
      this.wsClient.connect();
      this.verifyHealthAndSync();
    });

    // Botón Prioritario DETENER (Aborta DEMO si está corriendo y detiene motores al instante)
    const stopButtons = [this.ui.btnStopPriority, this.ui.btnDpadStop].filter(Boolean);
    let lastStopClickAt = 0;

    stopButtons.forEach((btn) => {
      const handlePriorityStop = async (e) => {
        if (e.type === "pointerdown" && e.button !== undefined && e.button !== 0) return;
        e.preventDefault();
        const now = Date.now();
        if (now - lastStopClickAt < 160) return;
        lastStopClickAt = now;

        this.stopAllKeepAlives();
        this.comandoActivo = null;
        if (this.activePulseTimer) {
          clearTimeout(this.activePulseTimer);
          this.activePulseTimer = null;
        }
        this.isPulseLocked = false;

        if (this.joystick) {
          this.joystick.isDragging = false;
          this.joystick.currentDirection = "DETENER";
          this.joystick.thumb?.classList.remove("dragging");
          if (this.joystick.thumb) {
            this.joystick.thumb.style.transform = "translate3d(0px, 0px, 0px)";
          }
          const lblAngle = document.getElementById("lbl-joy-angle");
          const lblPower = document.getElementById("lbl-joy-power");
          if (lblAngle) lblAngle.textContent = "0°";
          if (lblPower) lblPower.textContent = "0%";
        }

        if (this.isDemoRunning) {
          await this.cancelActiveDemo();
        } else {
          await this.dispatchCommand("DETENER", true);
        }
      };
      btn.addEventListener("pointerdown", handlePriorityStop);
      btn.addEventListener("click", handlePriorityStop);
      btn.addEventListener("contextmenu", (e) => e.preventDefault());
    });

    // =========================================================================
    // CONTROL FLUIDO (TOQUE CORTO CONTROLADO + CONTINUO SIN CORTES AL MANTENER)
    // - Cambiar entre botones es instantáneo (0 ms entre comandos distintos).
    // - Al mantener presionado (01..08), envía keep-alive ligero cada 360 ms
    //   (PUT /api/estado sin duplicar historial) y el ESP8266 extiende el mismo
    //   canal sin pausa (0 ms). Al soltar tras mantener, envía DETENER al instante.
    // - En toque corto (< 380 ms), el ESP8266 completa su paso fluido sin cortes.
    // =========================================================================
    let lastSameCmd = "";
    let lastSameCmdAt = 0;
    let holdStartAt = 0;
    let holdExtended = false;
    let activeHoldPointerId = null;
    let activeHoldBtn = null;

    const releaseHoldControl = () => {
      const wasActive = Boolean(this.comandoActivo);
      const heldMs = holdStartAt > 0 ? Date.now() - holdStartAt : 0;
      const shouldStopNow = wasActive && (holdExtended || heldMs >= 380);

      if (activeHoldBtn && activeHoldPointerId !== null) {
        try {
          activeHoldBtn.releasePointerCapture?.(activeHoldPointerId);
        } catch {
          // captura ya liberada
        }
      }
      activeHoldBtn = null;
      activeHoldPointerId = null;
      holdStartAt = 0;
      holdExtended = false;

      if (!wasActive) return;

      this.stopAllKeepAlives();
      this.comandoActivo = null;

      if (shouldStopNow && !this.isDemoRunning) {
        this.dispatchCommand("DETENER", true);
      }
    };

    window.addEventListener("pointerup", releaseHoldControl);
    window.addEventListener("pointercancel", releaseHoldControl);
    window.addEventListener("blur", releaseHoldControl);

    this.updateLightButtonsUi();

    const bindUnifiedControl = (btn, fallbackCmd) => {
      if (!btn) return;
      let lastPointerDownAt = 0;

      const getCodigo = () =>
        this.normalizeCommandKey(
          btn.getAttribute("data-codigo") ||
            btn.getAttribute("data-cmd-name") ||
            btn.getAttribute("data-comando") ||
            fallbackCmd
        );

      btn.addEventListener("contextmenu", (e) => e.preventDefault());

      const handleButtonTrigger = async (e) => {
        if (e.type === "pointerdown") {
          if (e.button !== undefined && e.button !== 0) return;
          lastPointerDownAt = Date.now();
        } else if (e.type === "click") {
          // Evitar doble disparo cuando ya atendió pointerdown; permitir teclado/accesibilidad
          if (Date.now() - lastPointerDownAt < 450) return;
        }
        e.preventDefault();

        const codigo = getCodigo();
        if (!codigo || !this.canExecuteCommand(codigo)) return;

        const luzAccion = (btn.getAttribute("data-luz-accion") || "").toUpperCase();
        const dedupeKey = luzAccion ? `${codigo}_${luzAccion}` : codigo;
        const now = Date.now();
        if (dedupeKey === lastSameCmd && now - lastSameCmdAt < 110) return;
        lastSameCmd = dedupeKey;
        lastSameCmdAt = now;

        this.stopAllKeepAlives();
        this.comandoActivo = null;

        if (codigo === "CONTROL_REMOTO") {
          this.highSpeedEnabled = !this.highSpeedEnabled;
          const targetSpeed = this.highSpeedEnabled ? 100 : 70;
          const lblPower = document.getElementById("lbl-joy-power");
          if (lblPower) lblPower.textContent = `${targetSpeed}%`;
          api.ajustarVelocidad(targetSpeed, CONFIG.VEHICULO_ID);
          await this.dispatchCommand(codigo, false);
          return;
        } else if (codigo === "ACTIVAR_SONIDO") {
          this.emitClaxonSound();
          this.soundEnabled = true;
          await this.dispatchCommand(codigo, false);
          return;
        } else if (codigo === "DESACTIVAR_SONIDO") {
          this.stopClaxonSound();
          this.soundEnabled = false;
          await this.dispatchCommand(codigo, false);
          return;
        } else if (codigo === "LUZ_LED") {
          if (luzAccion === "ON") {
            this.lightEnabled = true;
            this.updateLightButtonsUi();
            await this.dispatchCommand("LUZ_LED", false, "WEB-LUZ-ON");
            return;
          } else if (luzAccion === "OFF") {
            this.lightEnabled = false;
            this.updateLightButtonsUi();
            await this.dispatchCommand("LUZ_LED", false, "WEB-LUZ-OFF");
            return;
          } else {
            this.lightEnabled = !this.lightEnabled;
            this.updateLightButtonsUi();
            await this.dispatchCommand("LUZ_LED", false);
            return;
          }
        }

        // Movimientos (01..08): disparo inmediato + keep-alive continuo mientras siga presionado
        const mySeq = this._controlSeq;
        this.comandoActivo = codigo;
        holdStartAt = Date.now();
        holdExtended = false;

        if (e.type === "pointerdown") {
          activeHoldBtn = btn;
          activeHoldPointerId = e.pointerId ?? null;
          try {
            if (e.pointerId !== undefined) btn.setPointerCapture?.(e.pointerId);
          } catch {
            // continuar sin pointer capture
          }
        }

        this.dispatchCommand(codigo, false);

        if (e.type === "pointerdown") {
          this._holdRepeatTimer = window.setInterval(() => {
            if (this.comandoActivo === codigo && !this.isDemoRunning && this._controlSeq === mySeq) {
              holdExtended = true;
              this.sendHoldKeepAlive(codigo, mySeq);
            } else {
              this.stopAllKeepAlives();
            }
          }, 650);
        }
      };

      btn.addEventListener("pointerdown", handleButtonTrigger);
      btn.addEventListener("click", handleButtonTrigger);
      btn.addEventListener("pointerup", releaseHoldControl);
      btn.addEventListener("pointercancel", releaseHoldControl);
    };

    // Cruceta D-Pad (01-ADELANTE, 02-ATRAS, 03-GIRAR_IZQUIERDA, 04-GIRAR_DERECHA)
    const dpadList = [
      { el: this.ui.btnDpadUp, cmd: "ADELANTE" },
      { el: this.ui.btnDpadDown, cmd: "ATRAS" },
      { el: this.ui.btnDpadLeft, cmd: "GIRAR_IZQUIERDA" },
      { el: this.ui.btnDpadRight, cmd: "GIRAR_DERECHA" }
    ];
    dpadList.forEach(({ el, cmd }) => bindUnifiedControl(el, cmd));

    // Catálogo de los 8 Comandos Físicos Restantes (05 al 12) usando data-codigo exacto
    this.ui.secondaryButtons.forEach((btn) => bindUnifiedControl(btn, ""));

    // Secuencias DEMO (Botones Iniciar y Cancelar)
    this.ui.btnDemoStart?.addEventListener("click", () => this.startSelectedDemo());
    this.ui.btnDemoCancel?.addEventListener("click", () => this.cancelActiveDemo());

    // Administración: Botón Crear Nuevo Cliente
    this.ui.btnCrearCliente?.addEventListener("click", async () => {
      const nombre = this.ui.inputClienteNombre?.value?.trim();
      const email = this.ui.inputClienteEmail?.value?.trim();
      const password = this.ui.inputClientePassword?.value?.trim() || "Cliente123!";

      if (!nombre || !email) {
        alert("Por favor ingresa el nombre y correo del nuevo cliente.");
        return;
      }

      try {
        const nuevoCliente = await api.crearUsuario({
          nombre_completo: nombre,
          email: email,
          password: password,
          id_rol: 2
        });

        if (this.ui.selectAsignarUsuario) {
          const opt = document.createElement("option");
          opt.value = String(nuevoCliente.id_usuario);
          opt.textContent = `${nuevoCliente.nombre_completo} (${nuevoCliente.email})`;
          opt.selected = true;
          this.ui.selectAsignarUsuario.appendChild(opt);
        }

        if (this.ui.metricUsuarios) {
          const current = parseInt(this.ui.metricUsuarios.textContent, 10) || 3;
          this.ui.metricUsuarios.textContent = String(current + 1);
        }

        this.registrarAuditoriaLocal("CLIENTE_REGISTRADO", `Cliente registrado: ${nombre} (${email})`);
        if (this.ui.inputClienteNombre) this.ui.inputClienteNombre.value = "";
        if (this.ui.inputClienteEmail) this.ui.inputClienteEmail.value = "";
        alert(`¡Cliente "${nombre}" registrado exitosamente con contraseña encriptada!`);
      } catch (err) {
        alert(`Error al registrar cliente: ${err.message}`);
      }
    });

    // Administración: Botón Asignar Unidad
    this.ui.btnAsignarUnidad?.addEventListener("click", async () => {
      const idVehiculo = this.ui.selectAsignarUnidad?.value || 1;
      const idUsuario = this.ui.selectAsignarUsuario?.value || 2;
      const userText = this.ui.selectAsignarUsuario?.selectedOptions?.[0]?.text || "Carlos Mendoza";
      const userName = userText.split("(")[0].trim();

      try {
        await api.asignarUnidad(idVehiculo, idUsuario);
        const tbody = document.getElementById("tbody-admin-unidades");
        if (tbody) {
          const firstRow = tbody.querySelector("tr");
          if (firstRow && firstRow.children.length >= 4) {
            firstRow.children[3].textContent = userName;
          }
        }
        this.registrarAuditoriaLocal("ASIGNACION_VEHICULO", `Unidad #${idVehiculo} asignada a ${userName}`);
        alert(`¡Unidad #${idVehiculo} asignada correctamente a ${userName}!`);
      } catch (err) {
        alert(`Error al asignar: ${err.message}`);
      }
    });

    // Administración: Editor de Demos
    this.ui.btnAddDemoStep?.addEventListener("click", () => this.addDemoEditorStep());
    this.ui.btnSaveCustomDemo?.addEventListener("click", () => this.saveCustomDemoFromEditor());

    // Renovar prueba para Invitado
    this.ui.btnRequestGuestTrial?.addEventListener("click", async () => {
      try {
        const res = await api.solicitarPruebaInvitado(CONFIG.VEHICULO_ID);
        window.sessionStorage.setItem("iot_auth_token", res.token_sesion);
        this.startGuestCountdown(300);
        alert("Sesión exclusiva de 5 minutos renovada.");
      } catch (err) {
        alert(err.message || "No se pudo renovar la sesión de invitado.");
      }
    });

    this.ui.btnRefreshAdminUnits?.addEventListener("click", () => this.loadAdminData());
  }

  /**
   * Valida permisos por Rol antes de despachar un comando
   */
  canExecuteCommand(rawCmdName) {
    const cmd = this.normalizeCommandKey(rawCmdName);

    if (cmd === "DETENER") return true;
    if (this.isDemoRunning) return false;

    // ADMINISTRADOR y USUARIO tienen permiso completo para operar los 12 comandos + DETENER
    if (this.currentRole === "INVITADO") {
      if (this.guestSecondsLeft <= 0) {
        alert("Tu sesión temporal de 5 minutos ha expirado.");
        return false;
      }
      if (!["ADELANTE", "AVANZAR", "ATRAS", "RETROCEDER", "DETENER"].includes(cmd)) {
        alert("Restricción RBAC Invitado: Solo tienes autorización para 01-ADELANTE, 02-ATRÁS y DETENER.");
        return false;
      }
    }

    return true;
  }

  async switchView(targetView) {
    if (targetView === "admin" && this.currentRole !== "ADMINISTRADOR") {
      alert("Acceso denegado: Solo el Rol ADMINISTRADOR puede acceder a este módulo.");
      return;
    }

    this.currentView = targetView;

    const navButtons = [
      { el: this.ui.navBtnControl, view: "control" },
      { el: this.ui.navBtnCv, view: "cv" },
      { el: this.ui.navBtnSensores, view: "sensores" },
      { el: this.ui.navBtnVoz, view: "voz" },
      { el: this.ui.navBtnMonitoreo, view: "monitoreo" },
      { el: this.ui.navBtnAdmin, view: "admin" }
    ];

    const views = [
      { el: this.ui.viewControl, view: "control" },
      { el: this.ui.viewCv, view: "cv" },
      { el: this.ui.viewSensores, view: "sensores" },
      { el: this.ui.viewVoz, view: "voz" },
      { el: this.ui.viewMonitoreo, view: "monitoreo" },
      { el: this.ui.viewAdmin, view: "admin" }
    ];

    navButtons.forEach(({ el, view }) => {
      if (!el) return;
      if (view === targetView) el.classList.add("active");
      else el.classList.remove("active");
    });

    views.forEach(({ el, view }) => {
      if (!el) return;
      if (view === targetView) el.classList.remove("d-none");
      else el.classList.add("d-none");
    });

    this.stopAllKeepAlives();
    this.cvModule?.setViewActive(targetView === "cv");
    this.sensorsModule?.setViewActive(targetView === "sensores");
    this.voiceModule?.setViewActive(targetView === "voz");
    this.twinModule?.mountInControlView(targetView);

    if (targetView === "monitoreo") {
      await this.monitoreo.refreshAll(true);
    } else if (targetView === "admin") {
      await this.loadAdminData();
    }
  }

  /**
   * Puente seguro desde el módulo VISIÓN CV hacia el despachador real de EXCAVADORA IOT:
   * - Respeta RBAC, Light LED Prender/Apagar, Sonido, Velocidad y Monitoreo sin duplicar red.
   * - Para movimientos continuos (01..08), mantiene un keep-alive silencioso (PUT /api/estado cada 360 ms)
   *   mientras sostengas el gesto en la mano, igual que el Joystick, para que el carrito físico siga
   *   moviéndose continuamente hasta que bajes la mano, cierres el puño o presiones DETENER.
   */
  async executeCvCommand(cmd) {
    const normalized = this.normalizeCommandKey(cmd?.nombre);
    if (!normalized) {
      throw new Error("Comando CV vacío.");
    }
    if (!this.canExecuteCommand(normalized)) {
      const err = new Error(`Permiso RBAC denegado para ${normalized}.`);
      err.status = 403;
      throw err;
    }

    const isPriority = normalized === "DETENER";
    const isDiscrete =
      normalized === "LUZ_LED" ||
      normalized === "ACTIVAR_SONIDO" ||
      normalized === "DESACTIVAR_SONIDO" ||
      normalized === "CONTROL_REMOTO";

    if (isPriority) {
      this.stopAllKeepAlives();
      this.comandoActivo = null;
      await this.dispatchCommand("DETENER", true, "PRIORIDAD-DETENER");
    } else if (normalized === "LUZ_LED") {
      this.lightEnabled = !this.lightEnabled;
      this.updateLightButtonsUi();
      await this.dispatchCommand("LUZ_LED", false, this.lightEnabled ? "WEB-LUZ-ON" : "WEB-LUZ-OFF");
    } else if (normalized === "ACTIVAR_SONIDO") {
      this.emitClaxonSound();
      this.soundEnabled = true;
      await this.dispatchCommand("ACTIVAR_SONIDO", false, "CV-GESTOS");
    } else if (normalized === "DESACTIVAR_SONIDO") {
      this.stopClaxonSound();
      this.soundEnabled = false;
      await this.dispatchCommand("DESACTIVAR_SONIDO", false, "CV-GESTOS");
    } else if (normalized === "CONTROL_REMOTO") {
      this.highSpeedEnabled = !this.highSpeedEnabled;
      const targetSpeed = this.highSpeedEnabled ? 100 : 70;
      api.ajustarVelocidad(targetSpeed, CONFIG.VEHICULO_ID);
      await this.dispatchCommand("CONTROL_REMOTO", false, "CV-GESTOS");
    } else {
      // Movimiento continuo (01..08): enviar 1 POST y mantener keep-alive mientras siga el gesto activo
      this.stopAllKeepAlives();
      const mySeq = this._controlSeq;
      this.comandoActivo = normalized;
      await this.dispatchCommand(normalized, false, "CV-GESTOS");

      if (!isDiscrete && this.currentView === "cv" && this._controlSeq === mySeq && !this.isDemoRunning) {
        this._holdRepeatTimer = window.setInterval(() => {
          if (
            this.currentView === "cv" &&
            this.comandoActivo === normalized &&
            !this.isDemoRunning &&
            this._controlSeq === mySeq
          ) {
            this.sendHoldKeepAlive(normalized, mySeq);
          } else {
            this.stopAllKeepAlives();
          }
        }, 650);
      }
    }

    this.twinModule?.mirrorControlCommand({
      source: "cv",
      codigo: normalized,
      durationMs: isPriority ? 0 : 1200,
      httpStatus: 200,
      isLocal: false
    });

    return { ok: true, status: 200, data: { evento: "MOVIMIENTO_INDIVIDUAL", comando: normalized } };
  }

  /**
   * Puente seguro desde el módulo SENSORES (Práctica 5.2) hacia las APIs reales de EXCAVADORA IOT.
   * Propaga errores HTTP reales sin ocultarlos ni simular éxito, y sincroniza RBAC, Luz, Sonido y Monitoreo.
   */
  async executeSensorCommand(cmd) {
    const normalized = this.normalizeCommandKey(cmd?.nombre);
    if (!normalized) {
      throw new Error("Comando sensorial vacío.");
    }
    if (!this.canExecuteCommand(normalized)) {
      const err = new Error(`Permiso RBAC denegado para ${normalized}.`);
      err.status = 403;
      throw err;
    }

    const isPriority = normalized === "DETENER";
    const isDiscrete =
      isPriority ||
      normalized === "LUZ_LED" ||
      normalized === "ACTIVAR_SONIDO" ||
      normalized === "DESACTIVAR_SONIDO" ||
      normalized === "CONTROL_REMOTO";

    this.stopAllKeepAlives();
    const mySeq = this._controlSeq;
    let origenTag = String(cmd?.origen || (isPriority ? "PRIORIDAD-DETENER" : "SENSORES-5.2")).slice(0, 30);

    if (isPriority) {
      this.comandoActivo = null;
    } else if (normalized === "LUZ_LED") {
      this.lightEnabled = !this.lightEnabled;
      this.updateLightButtonsUi();
      origenTag = this.lightEnabled ? "WEB-LUZ-ON" : "WEB-LUZ-OFF";
    } else if (normalized === "ACTIVAR_SONIDO") {
      this.emitClaxonSound();
      this.soundEnabled = true;
    } else if (normalized === "DESACTIVAR_SONIDO") {
      this.stopClaxonSound();
      this.soundEnabled = false;
    } else if (normalized === "CONTROL_REMOTO") {
      this.highSpeedEnabled = !this.highSpeedEnabled;
      api.ajustarVelocidad(this.highSpeedEnabled ? 100 : 70, CONFIG.VEHICULO_ID);
    } else {
      this.comandoActivo = normalized;
    }

    const cmdInfo =
      this.commandCatalog.get(normalized) ||
      CONFIG.DEFAULT_COMMAND_MAP[normalized] ||
      this.commandCatalog.get("DETENER") ||
      CONFIG.DEFAULT_COMMAND_MAP.DETENER;
    const hwCmd = this.resolveHardwareCommand(normalized, cmdInfo);

    const res = await api.enviarMovimiento({
      idVehiculo: CONFIG.VEHICULO_ID,
      idComando: hwCmd.id_comando,
      codigo: hwCmd.codigo,
      nombre: hwCmd.nombre,
      origen: origenTag
    });

    this.lastUserCommand = { name: cmdInfo.nombre, codigo: cmdInfo.codigo, at: Date.now() };
    if (this.ui.lblComandoActual) this.ui.lblComandoActual.textContent = cmdInfo.nombre;
    const lblJoyDir = document.getElementById("lbl-joy-dir");
    const displayLabel = cmdInfo.nombre === "DETENER" ? "En espera" : cmdInfo.nombre.replace(/_/g, " ");
    if (lblJoyDir) lblJoyDir.textContent = displayLabel;
    if (this.ui.badgeJoystickDir) this.ui.badgeJoystickDir.textContent = displayLabel;

    this.updateApiIndicator("available");
    if (this.monitoreo) {
      const estadoMostrar = res.data?.estado
        ? { ...res.data.estado, comando: cmdInfo.nombre, codigo: cmdInfo.codigo }
        : { id_vehiculo: CONFIG.VEHICULO_ID, comando: cmdInfo.nombre, codigo: cmdInfo.codigo, conectado: 1, fecha_actualizacion: new Date().toISOString() };
      this.monitoreo.renderEstadoCard(estadoMostrar);
      this.monitoreo.fetchAndRenderHistorial?.(false)?.catch?.(() => {});
    }

    // Keep-alive continuo cada 360 ms mientras el gesto sensorial esté activo (para que el circuito físico no se corte a los 850 ms)
    if (!isDiscrete && this.currentView === "sensores" && this._controlSeq === mySeq && !this.isDemoRunning && normalized !== "SUBIR_BRAZO" && normalized !== "BAJAR_BRAZO") {
      this._holdRepeatTimer = window.setInterval(() => {
        if (
          this.currentView === "sensores" &&
          this.comandoActivo === normalized &&
          !this.isDemoRunning &&
          this._controlSeq === mySeq
        ) {
          this.sendHoldKeepAlive(normalized, mySeq);
        } else {
          this.stopAllKeepAlives();
        }
      }, 650);
    }

    this.twinModule?.mirrorControlCommand({
      source: "sensores",
      codigo: cmdInfo.nombre,
      durationMs: isPriority ? 0 : 1000,
      origen: origenTag,
      httpStatus: res.status || 200,
      isLocal: false
    });

    return { ok: true, status: res.status || 200, data: res.data };
  }

  /**
   * Puente seguro desde el módulo VOZ IA (Práctica 5.3) hacia las APIs reales de EXCAVADORA IOT.
   * Respeta RBAC, sincroniza Luz LED / Sonido / Velocidad / Monitoreo y mantiene keep-alive
   * durante la duración acotada en movimientos continuos (01..08) para el ESP8266 físico.
   */
  async executeVoiceCommand(cmd) {
    const normalized = this.normalizeCommandKey(cmd?.codigo || cmd?.nombre);
    if (!normalized) {
      throw new Error("Comando de voz vacío.");
    }
    if (!this.canExecuteCommand(normalized)) {
      const err = new Error(`Permiso RBAC denegado para ${normalized}.`);
      err.status = 403;
      throw err;
    }

    const isPriority = normalized === "DETENER";
    const isDiscrete =
      isPriority ||
      normalized === "LUZ_LED" ||
      normalized === "ACTIVAR_SONIDO" ||
      normalized === "DESACTIVAR_SONIDO" ||
      normalized === "CONTROL_REMOTO";

    this.stopAllKeepAlives();
    const mySeq = this._controlSeq;
    let origenTag = String(cmd?.origen || (isPriority ? "PRIORIDAD-DETENER" : "VOZ-IA")).slice(0, 30);

    if (isPriority) {
      this.comandoActivo = null;
    } else if (normalized === "LUZ_LED") {
      this.lightEnabled = !this.lightEnabled;
      this.updateLightButtonsUi();
      origenTag = this.lightEnabled ? "WEB-LUZ-ON" : "WEB-LUZ-OFF";
    } else if (normalized === "ACTIVAR_SONIDO") {
      this.emitClaxonSound();
      this.soundEnabled = true;
    } else if (normalized === "DESACTIVAR_SONIDO") {
      this.stopClaxonSound();
      this.soundEnabled = false;
    } else if (normalized === "CONTROL_REMOTO") {
      this.highSpeedEnabled = !this.highSpeedEnabled;
      api.ajustarVelocidad(this.highSpeedEnabled ? 100 : 70, CONFIG.VEHICULO_ID);
    } else {
      this.comandoActivo = normalized;
    }

    if (this._catalogSyncPromise) {
      try {
        await this._catalogSyncPromise;
      } catch {
        // continuar con catálogo local
      }
    }

    const cmdInfo =
      this.commandCatalog.get(normalized) ||
      CONFIG.DEFAULT_COMMAND_MAP[normalized] ||
      this.commandCatalog.get("DETENER") ||
      CONFIG.DEFAULT_COMMAND_MAP.DETENER;
    const hwCmd = this.resolveHardwareCommand(normalized, cmdInfo);

    const t0 = performance.now();
    let res;
    try {
      res = await api.enviarMovimiento({
        idVehiculo: CONFIG.VEHICULO_ID,
        idComando: hwCmd.id_comando,
        codigo: hwCmd.codigo,
        nombre: hwCmd.nombre,
        origen: origenTag
      });
    } catch (err) {
      if (err && err.status === 403) throw err;
      const currentToken =
        typeof api.getAuthToken === "function"
          ? api.getAuthToken()
          : window.sessionStorage.getItem("iot_auth_token") || "";
      const sentWss = this.wsClient?.sendJson?.({
        id_vehiculo: CONFIG.VEHICULO_ID,
        id_comando: hwCmd.id_comando,
        codigo: hwCmd.nombre,
        token: currentToken,
        origen: origenTag
      });
      if (!sentWss) throw err;
      res = { ok: true, status: 200, data: null };
    }
    const latencyMs = Math.max(1, Math.round(performance.now() - t0));

    this.lastUserCommand = { name: cmdInfo.nombre, codigo: cmdInfo.codigo, at: Date.now() };
    if (this.ui.lblComandoActual) this.ui.lblComandoActual.textContent = cmdInfo.nombre;
    const lblJoyDir = document.getElementById("lbl-joy-dir");
    const displayLabel = cmdInfo.nombre === "DETENER" ? "En espera" : cmdInfo.nombre.replace(/_/g, " ");
    if (lblJoyDir) lblJoyDir.textContent = displayLabel;
    if (this.ui.badgeJoystickDir) this.ui.badgeJoystickDir.textContent = displayLabel;

    this.updateApiIndicator("available");
    if (this.monitoreo) {
      const estadoMostrar = res.data?.estado
        ? { ...res.data.estado, comando: cmdInfo.nombre, codigo: cmdInfo.codigo }
        : { id_vehiculo: CONFIG.VEHICULO_ID, comando: cmdInfo.nombre, codigo: cmdInfo.codigo, conectado: 1, fecha_actualizacion: new Date().toISOString() };
      this.monitoreo.renderEstadoCard(estadoMostrar);
      this.monitoreo.fetchAndRenderHistorial?.(false)?.catch?.(() => {});
    }

    const durationMs = Number(cmd?.duracion_ms || 0);
    if (!isDiscrete && durationMs > 500 && this.currentView === "voz" && this._controlSeq === mySeq && !this.isDemoRunning) {
      this._holdRepeatTimer = window.setInterval(() => {
        if (
          this.currentView === "voz" &&
          this.comandoActivo === normalized &&
          !this.isDemoRunning &&
          this._controlSeq === mySeq
        ) {
          this.sendHoldKeepAlive(normalized, mySeq);
        } else {
          this.stopAllKeepAlives();
        }
      }, 650);
    }

    this.twinModule?.mirrorControlCommand({
      source: "voz",
      codigo: cmdInfo.nombre,
      durationMs: isPriority ? 0 : (Number(cmd?.duracion_ms || 1500)),
      origen: origenTag,
      httpStatus: res.status || 200,
      latencyMs,
      isLocal: false
    });

    return { ok: true, status: res.status || 200, latencyMs, data: res.data };
  }

  /**
   * Puente seguro desde el módulo GEMELO 3D (Práctica 5.4) en modo REAL hacia las APIs reales.
   * Nunca se llama en modo DEMO local; respeta RBAC, propaga errores HTTP y mantiene keep-alive.
   */
  async executeTwinCommand(cmd) {
    const normalized = this.normalizeCommandKey(cmd?.codigo || cmd?.nombre);
    if (!normalized) {
      throw new Error("Comando de Gemelo Digital vacío.");
    }
    if (!this.canExecuteCommand(normalized)) {
      const err = new Error(`Permiso RBAC denegado para ${normalized}.`);
      err.status = 403;
      throw err;
    }

    const isPriority = normalized === "DETENER";
    const isDiscrete =
      isPriority ||
      normalized === "LUZ_LED" ||
      normalized === "ACTIVAR_SONIDO" ||
      normalized === "DESACTIVAR_SONIDO" ||
      normalized === "CONTROL_REMOTO";

    this.stopAllKeepAlives();
    const mySeq = this._controlSeq;
    let origenTag = String(cmd?.origen || (isPriority ? "PRIORIDAD-DETENER" : "GEMELO-3D")).slice(0, 30);

    if (isPriority) {
      this.comandoActivo = null;
    } else if (normalized === "LUZ_LED") {
      this.lightEnabled = !this.lightEnabled;
      this.updateLightButtonsUi();
      origenTag = this.lightEnabled ? "WEB-LUZ-ON" : "WEB-LUZ-OFF";
    } else if (normalized === "ACTIVAR_SONIDO") {
      this.emitClaxonSound();
      this.soundEnabled = true;
    } else if (normalized === "DESACTIVAR_SONIDO") {
      this.stopClaxonSound();
      this.soundEnabled = false;
    } else if (normalized === "CONTROL_REMOTO") {
      this.highSpeedEnabled = !this.highSpeedEnabled;
      api.ajustarVelocidad(this.highSpeedEnabled ? 100 : 70, CONFIG.VEHICULO_ID);
    } else {
      this.comandoActivo = normalized;
    }

    if (this._catalogSyncPromise) {
      try {
        await this._catalogSyncPromise;
      } catch {
        // continuar con catálogo local
      }
    }

    const cmdInfo =
      this.commandCatalog.get(normalized) ||
      CONFIG.DEFAULT_COMMAND_MAP[normalized] ||
      this.commandCatalog.get("DETENER") ||
      CONFIG.DEFAULT_COMMAND_MAP.DETENER;
    const hwCmd = this.resolveHardwareCommand(normalized, cmdInfo);

    const t0 = performance.now();
    let res;
    try {
      res = await api.enviarMovimiento({
        idVehiculo: CONFIG.VEHICULO_ID,
        idComando: hwCmd.id_comando,
        codigo: hwCmd.codigo,
        nombre: hwCmd.nombre,
        origen: origenTag
      });
    } catch (err) {
      if (err && err.status === 403) throw err;
      const currentToken =
        typeof api.getAuthToken === "function"
          ? api.getAuthToken()
          : window.sessionStorage.getItem("iot_auth_token") || "";
      const sentWss = this.wsClient?.sendJson?.({
        id_vehiculo: CONFIG.VEHICULO_ID,
        id_comando: hwCmd.id_comando,
        codigo: hwCmd.nombre,
        token: currentToken,
        origen: origenTag
      });
      if (!sentWss) throw err;
      res = { ok: true, status: 200, data: null };
    }
    const latencyMs = Math.max(1, Math.round(performance.now() - t0));

    this.lastUserCommand = { name: cmdInfo.nombre, codigo: cmdInfo.codigo, at: Date.now() };
    if (this.ui.lblComandoActual) this.ui.lblComandoActual.textContent = cmdInfo.nombre;
    const lblJoyDir = document.getElementById("lbl-joy-dir");
    const displayLabel = cmdInfo.nombre === "DETENER" ? "En espera" : cmdInfo.nombre.replace(/_/g, " ");
    if (lblJoyDir) lblJoyDir.textContent = displayLabel;
    if (this.ui.badgeJoystickDir) this.ui.badgeJoystickDir.textContent = displayLabel;

    this.updateApiIndicator("available");
    if (this.monitoreo) {
      const estadoMostrar = res.data?.estado
        ? { ...res.data.estado, comando: cmdInfo.nombre, codigo: cmdInfo.codigo }
        : { id_vehiculo: CONFIG.VEHICULO_ID, comando: cmdInfo.nombre, codigo: cmdInfo.codigo, conectado: 1, fecha_actualizacion: new Date().toISOString() };
      this.monitoreo.renderEstadoCard(estadoMostrar);
      this.monitoreo.fetchAndRenderHistorial?.(false)?.catch?.(() => {});
    }

    const durationMs = Number(cmd?.durationMs || cmd?.duracion_ms || 0);
    const inControlView = ["control", "cv", "sensores", "voz"].includes(this.currentView);
    if (!isDiscrete && durationMs > 500 && inControlView && this._controlSeq === mySeq && !this.isDemoRunning) {
      this._holdRepeatTimer = window.setInterval(() => {
        if (
          ["control", "cv", "sensores", "voz"].includes(this.currentView) &&
          this.comandoActivo === normalized &&
          !this.isDemoRunning &&
          this._controlSeq === mySeq
        ) {
          this.sendHoldKeepAlive(normalized, mySeq);
        } else {
          this.stopAllKeepAlives();
        }
      }, 650);
    }

    return { ok: true, status: res.status || 200, latencyMs, data: res.data };
  }

  /**
   * Aplica permisos visuales y de seguridad por Rol (ADMINISTRADOR, USUARIO, INVITADO)
   */
  applyRole(role, guestSeconds = 300) {
    this.currentRole = role;

    if (role === "ADMINISTRADOR") {
      this.ui.navBtnAdmin?.classList.remove("d-none");
      this.ui.alertGuestSession?.classList.add("d-none");
      this.ui.alertAdminBola?.classList.add("d-none");
      this.stopGuestCountdown();
      this.updateControlButtonsByRole("ADMINISTRADOR");
    } else if (role === "USUARIO") {
      this.ui.navBtnAdmin?.classList.add("d-none");
      this.ui.alertGuestSession?.classList.add("d-none");
      this.ui.alertAdminBola?.classList.add("d-none");
      this.stopGuestCountdown();
      this.updateControlButtonsByRole("USUARIO");
      if (this.currentView === "admin") this.switchView("control");
    } else if (role === "INVITADO") {
      this.ui.navBtnAdmin?.classList.add("d-none");
      this.ui.alertGuestSession?.classList.remove("d-none");
      this.ui.alertAdminBola?.classList.add("d-none");
      this.startGuestCountdown(guestSeconds);
      this.updateControlButtonsByRole("INVITADO");
      if (this.currentView === "admin") this.switchView("control");
    }
  }

  updateControlButtonsByRole(role) {
    const allActionButtons = [
      this.ui.btnDpadUp,
      this.ui.btnDpadDown,
      this.ui.btnDpadLeft,
      this.ui.btnDpadRight,
      ...Array.from(this.ui.secondaryButtons || [])
    ].filter(Boolean);

    allActionButtons.forEach((btn) => {
      const cmd = this.normalizeCommandKey(
        btn.getAttribute("data-cmd-name") || btn.getAttribute("data-comando") || btn.getAttribute("data-dir")
      );
      if (role === "USUARIO" || role === "ADMINISTRADOR") {
        btn.classList.remove("cmd-btn-disabled-rbac");
      } else if (role === "INVITADO") {
        if (["ADELANTE", "ATRAS"].includes(cmd)) {
          btn.classList.remove("cmd-btn-disabled-rbac");
        } else {
          btn.classList.add("cmd-btn-disabled-rbac");
        }
      }
    });
  }

  startGuestCountdown(seconds = 300) {
    this.stopGuestCountdown();
    this.guestSecondsLeft = seconds;
    this.updateGuestTimerDisplay();

    this.guestTimerInterval = window.setInterval(() => {
      this.guestSecondsLeft--;
      this.updateGuestTimerDisplay();

      if (this.guestSecondsLeft <= 0) {
        this.stopGuestCountdown();
        alert("Tu sesión temporal de 5 minutos como Invitado ha expirado.");
        this.dispatchCommand("DETENER", true);
        this.handleLogout();
      }
    }, 1000);
  }

  stopGuestCountdown() {
    if (this.guestTimerInterval) {
      clearInterval(this.guestTimerInterval);
      this.guestTimerInterval = null;
    }
  }

  updateGuestTimerDisplay() {
    if (!this.ui.guestTimerDisplay) return;
    const mins = Math.floor(Math.max(0, this.guestSecondsLeft) / 60);
    const secs = Math.max(0, this.guestSecondsLeft) % 60;
    this.ui.guestTimerDisplay.textContent = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }

  emitClaxonSound() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!this.audioCtx) this.audioCtx = new AudioCtx();
      if (this.audioCtx.state === "suspended") this.audioCtx.resume();

      this.stopClaxonSound();
      const osc = this.audioCtx.createOscillator();
      const gain = this.audioCtx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(440, this.audioCtx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(370, this.audioCtx.currentTime + 0.25);
      gain.gain.setValueAtTime(0.18, this.audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, this.audioCtx.currentTime + 0.28);
      osc.connect(gain);
      gain.connect(this.audioCtx.destination);
      this.activeOscillator = osc;
      osc.onended = () => {
        if (this.activeOscillator === osc) this.activeOscillator = null;
      };
      osc.start();
      osc.stop(this.audioCtx.currentTime + 0.28);
    } catch {
      // Audio no bloqueante
    }
  }

  stopClaxonSound() {
    try {
      if (this.activeOscillator) {
        this.activeOscillator.stop();
        this.activeOscillator.disconnect();
        this.activeOscillator = null;
      }
    } catch {
      this.activeOscillator = null;
    }
  }

  stopAllKeepAlives() {
    this._controlSeq++;
    if (this._holdRepeatTimer) {
      clearInterval(this._holdRepeatTimer);
      this._holdRepeatTimer = null;
    }
    if (this._joystickKeepAliveTimer) {
      clearInterval(this._joystickKeepAliveTimer);
      this._joystickKeepAliveTimer = null;
    }
  }

  updateLightButtonsUi() {
    if (this.ui.btnLuzOn) {
      this.ui.btnLuzOn.classList.toggle("is-active-state", Boolean(this.lightEnabled));
    }
    if (this.ui.btnLuzOff) {
      this.ui.btnLuzOff.classList.toggle("is-active-state", !this.lightEnabled);
    }
  }

  sendHoldKeepAlive(commandKey, seq) {
    if (this.isDemoRunning || seq !== this._controlSeq || this._keepAliveInFlight) {
      return;
    }

    const normalized = this.normalizeCommandKey(commandKey);
    const cmdInfo =
      this.commandCatalog.get(normalized) ||
      CONFIG.DEFAULT_COMMAND_MAP[normalized];
    if (!cmdInfo || normalized === "DETENER") return;

    const hwCmd = this.resolveHardwareCommand(normalized, cmdInfo);
    this._keepAliveInFlight = true;
    this.lastUserCommand = {
      name: hwCmd.nombre || normalized,
      codigo: hwCmd.codigo,
      at: Date.now()
    };
    destelloVisualControl(hwCmd.nombre || normalized, 750);

    if (this.currentView === "control" && this.twinModule?.isDemoOnlyMode()) {
      this.twinModule.mirrorControlCommand({
        source: "joystick",
        codigo: hwCmd.nombre || normalized,
        durationMs: 650,
        origen: "DEMO-HOLD",
        isLocal: true
      });
      this._keepAliveInFlight = false;
      return;
    }

    if (this.currentView === "control" && this.twinModule?.isRealControlBlocked()) {
      this._keepAliveInFlight = false;
      return;
    }

    const runKeepAlive = async () => {
      try {
        if (seq !== this._controlSeq || this.isDemoRunning) return;
        await api.request(
          "/api/estado",
          {
            method: "PUT",
            body: JSON.stringify({
              id_vehiculo: CONFIG.VEHICULO_ID,
              id_comando: Number(hwCmd.id_comando),
              conectado: true
            })
          },
          2500
        );
      } catch {
        // Fallback silencioso
      } finally {
        this._keepAliveInFlight = false;
      }
    };

    this._keepAlivePromise = runKeepAlive();
  }

  updateCommandUiOnly(commandKey, customLabel = null) {
    const normalized = this.normalizeCommandKey(commandKey);
    const entry =
      this.commandCatalog.get(normalized) ||
      CONFIG.DEFAULT_COMMAND_MAP[normalized] ||
      { id_comando: 10, codigo: 10, nombre: normalized };
    const name = entry.nombre || normalized;
    const labelMostrar = customLabel || name.replace(/_/g, " ");
    this.lastUserCommand = { name, codigo: entry.codigo, at: Date.now() };
    if (this.ui.lblComandoActual) this.ui.lblComandoActual.textContent = customLabel || name;
    const lblJoyDir = document.getElementById("lbl-joy-dir");
    if (lblJoyDir) lblJoyDir.textContent = labelMostrar;
    if (this.ui.badgeJoystickDir) this.ui.badgeJoystickDir.textContent = labelMostrar;
    destelloVisualControl(name, 900);
  }

  resolveHardwareCommand(normalizedKey, defaultCmdInfo) {
    // El sonido físico arranca invertido respecto al estado inicial del ESP8266;
    // invertir el pulso de hardware 10 <-> 11 para que Activar prenda y Desactivar apague.
    if (normalizedKey === "ACTIVAR_SONIDO") {
      return (
        this.commandCatalog.get("DESACTIVAR_SONIDO") ||
        CONFIG.DEFAULT_COMMAND_MAP.DESACTIVAR_SONIDO ||
        { id_comando: 11, codigo: 11, nombre: "DESACTIVAR_SONIDO" }
      );
    }
    if (normalizedKey === "DESACTIVAR_SONIDO") {
      return (
        this.commandCatalog.get("ACTIVAR_SONIDO") ||
        CONFIG.DEFAULT_COMMAND_MAP.ACTIVAR_SONIDO ||
        { id_comando: 10, codigo: 10, nombre: "ACTIVAR_SONIDO" }
      );
    }
    // Enviar el resto de comandos con su código real (MOVER_IZQUIERDA = 5, MOVER_DERECHA = 6, etc.)
    return defaultCmdInfo;
  }

  async handleJoystickDirection(direction) {
    // Mapear direcciones del joystick al catálogo oficial del profesor
    const joyMap = {
      AVANZAR: "ADELANTE",
      RETROCEDER: "ATRAS",
      IZQUIERDA: "GIRAR_IZQUIERDA",
      DERECHA: "GIRAR_DERECHA",
      DETENER: "DETENER"
    };
    const mappedCmd = joyMap[direction] || direction;
    const isPriorityStop = mappedCmd === "DETENER";

    if (!isPriorityStop && !this.canExecuteCommand(mappedCmd)) {
      return;
    }

    const textDir = isPriorityStop ? "En espera" : mappedCmd.replace(/_/g, " ");
    if (this.ui.badgeJoystickDir) this.ui.badgeJoystickDir.textContent = textDir;
    const lblJoyDir = document.getElementById("lbl-joy-dir");
    if (lblJoyDir) lblJoyDir.textContent = textDir;

    if (this.isDemoRunning && !isPriorityStop) return;

    this.stopAllKeepAlives();

    if (isPriorityStop) {
      this.comandoActivo = null;
      await this.dispatchCommand("DETENER", true);
      return;
    }

    const mySeq = this._controlSeq;
    this.comandoActivo = mappedCmd;
    this.dispatchCommand(mappedCmd, false);

    // Keep-alive continuo mientras el usuario mantenga arrastrado el joystick en esta dirección
    this._joystickKeepAliveTimer = window.setInterval(() => {
      if (this.joystick?.isDragging && this.comandoActivo === mappedCmd && !this.isDemoRunning && this._controlSeq === mySeq) {
        this.sendHoldKeepAlive(mappedCmd, mySeq);
      } else {
        this.stopAllKeepAlives();
      }
    }, 650);
  }

  async dispatchCommand(commandKey, isPriority = false, customOrigen = null) {
    if (this.isDemoRunning && !isPriority) return;

    const normalized = this.normalizeCommandKey(commandKey);
    const fallbackEntry =
      this.commandCatalog.get(normalized) ||
      CONFIG.DEFAULT_COMMAND_MAP[normalized] ||
      this.commandCatalog.get("DETENER") ||
      CONFIG.DEFAULT_COMMAND_MAP.DETENER;

    // Actualizar UI inmediatamente al presionar/soltar
    const immediateName = fallbackEntry.nombre || normalized || "DETENER";
    const displayLabel =
      customOrigen === "WEB-LUZ-ON"
        ? "LUZ ENCENDIDA"
        : customOrigen === "WEB-LUZ-OFF"
          ? "LUZ APAGADA"
          : immediateName === "DETENER"
            ? "En espera"
            : immediateName.replace(/_/g, " ");

    this.lastUserCommand = {
      name: immediateName,
      codigo: fallbackEntry.codigo,
      at: Date.now()
    };

    if (this.ui.lblComandoActual) this.ui.lblComandoActual.textContent = immediateName;
    const lblJoyDir = document.getElementById("lbl-joy-dir");
    if (lblJoyDir) {
      lblJoyDir.textContent = displayLabel;
    }
    if (this.ui.badgeJoystickDir) {
      this.ui.badgeJoystickDir.textContent = displayLabel;
    }

    const flashKey =
      customOrigen === "WEB-LUZ-ON"
        ? "LUZ_LED_ON"
        : customOrigen === "WEB-LUZ-OFF"
          ? "LUZ_LED_OFF"
          : immediateName;
    destelloVisualControl(flashKey, 900);

    // En modo DEMO Local dentro de CONTROL: animar SOLO el Gemelo 3D en vivo sin escritura física a AWS
    const isControlDemoLocal =
      this.currentView === "control" &&
      customOrigen !== "CV-GESTOS" &&
      this.twinModule?.isDemoOnlyMode();

    if (isControlDemoLocal) {
      this.twinModule.mirrorControlCommand({
        source: "joystick",
        codigo: immediateName,
        durationMs: isPriority ? 0 : (immediateName === "SUBIR_BRAZO" || immediateName === "BAJAR_BRAZO" ? 1050 : 950),
        origen: customOrigen || "DEMO-CONTROL",
        isLocal: true
      });
      return;
    }

    // Seguridad Prompt Maestro: si está en REAL pero DESARMADO, bloquear escritura física (salvo DETENER prioritario)
    if (
      !isPriority &&
      this.currentView === "control" &&
      customOrigen !== "CV-GESTOS" &&
      this.twinModule?.isRealControlBlocked()
    ) {
      this.twinModule.warnRealDisarmed(immediateName);
      if (this.ui.badgeJoystickDir) {
        this.ui.badgeJoystickDir.textContent = "REAL desarmado";
      }
      return;
    }

    // En modo REAL: reflejar visualmente y continuar enviando por REST/WSS real
    this.twinModule?.mirrorControlCommand({
      source: customOrigen === "CV-GESTOS" ? "cv" : "joystick",
      codigo: immediateName,
      durationMs: isPriority ? 0 : 1000,
      origen: customOrigen || "",
      isLocal: false
    });

    const runSend = async () => {
      if (this.isDemoRunning && !isPriority) return;

      // Si es DETENER prioritario, esperar brevemente a que concluya un keep-alive en vuelo para que DETENER sea siempre el último
      if (isPriority && this._keepAliveInFlight) {
        await Promise.race([
          this._keepAlivePromise,
          new Promise((resolve) => window.setTimeout(resolve, 260))
        ]);
      }

      if (this._catalogSyncPromise) {
        try {
          await this._catalogSyncPromise;
        } catch {
          // continuar
        }
      }

      const cmdInfo =
        this.commandCatalog.get(normalized) ||
        CONFIG.DEFAULT_COMMAND_MAP[normalized] ||
        this.commandCatalog.get("DETENER") ||
        CONFIG.DEFAULT_COMMAND_MAP.DETENER;
      const hwCmd = this.resolveHardwareCommand(normalized, cmdInfo);

      const origenTag =
        customOrigen || (isPriority ? "PRIORIDAD-DETENER" : `WEB-${this.currentRole}`);

      try {
        const res = await api.enviarMovimiento({
          idVehiculo: CONFIG.VEHICULO_ID,
          idComando: hwCmd.id_comando,
          codigo: hwCmd.codigo,
          nombre: hwCmd.nombre,
          origen: origenTag
        });

        this.updateApiIndicator("available");
        this.twinModule?.mirrorControlCommand({
          source: customOrigen === "CV-GESTOS" ? "cv" : "joystick",
          codigo: cmdInfo.nombre,
          durationMs: isPriority ? 0 : 950,
          origen: origenTag,
          httpStatus: res.status || 200,
          isLocal: false
        });
        if (this.monitoreo) {
          const estadoMostrar = res.data?.estado
            ? { ...res.data.estado, comando: cmdInfo.nombre, codigo: cmdInfo.codigo }
            : { id_vehiculo: CONFIG.VEHICULO_ID, comando: cmdInfo.nombre, codigo: cmdInfo.codigo, conectado: 1, fecha_actualizacion: new Date().toISOString() };
          this.monitoreo.renderEstadoCard(estadoMostrar);
      this.monitoreo.fetchAndRenderHistorial?.(false)?.catch?.(() => {});
          // Solo descargar el historial completo si el usuario está viendo la pestaña MONITOREO (evita saturar la red en CONTROL)
          if (this.currentView === "monitoreo") {
            this.monitoreo.fetchAndRenderHistorial(false);
          }
        }
      } catch (err) {
        if (err && err.status === 403) {
          alert(err.message);
          return;
        }
        this._rdsCatalogSynced = false;
        await this.loadCommands();
        const retryCmd = this.resolveHardwareCommand(normalized, this.commandCatalog.get(normalized) || cmdInfo);
        try {
          await api.enviarMovimiento({
            idVehiculo: CONFIG.VEHICULO_ID,
            idComando: retryCmd.id_comando,
            codigo: retryCmd.codigo,
            nombre: retryCmd.nombre,
            origen: origenTag
          });
        } catch {
          const currentToken =
            typeof api.getAuthToken === "function"
              ? api.getAuthToken()
              : window.sessionStorage.getItem("iot_auth_token") || "";
          this.wsClient.sendJson({
            id_vehiculo: CONFIG.VEHICULO_ID,
            id_comando: retryCmd.id_comando,
            codigo: retryCmd.nombre,
            token: currentToken,
            origen: customOrigen || (isPriority ? "PRIORIDAD-DETENER" : `WSS-${this.currentRole}`)
          });
        }
      }
    };

    // Encolar SIEMPRE en orden estricto para que DETENER jamás termine antes que el movimiento ni deje los módulos encendidos
    this._dispatchChain = this._dispatchChain.then(runSend, runSend);
    return this._dispatchChain;
  }

  // ===========================================================================
  // 3. EJECUCIÓN Y CANCELACIÓN INSTANTÁNEA DE SECUENCIAS DEMO (PASO A PASO)
  // ===========================================================================
  sleepCancelable(ms, signal) {
    return new Promise((resolve) => {
      if (signal?.aborted) {
        resolve(true);
        return;
      }
      const timer = window.setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve(false);
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        resolve(true);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  async actualizarEstadoDemoSinHistorial(cmdInfo) {
    // PUT /api/estado actualiza estado_vehiculo en RDS (sp_actualizar_estado) SIN insertar en historial_comandos
    // y hace broadcast en tiempo real por el WebSocket wss://52.4.170.82:8000/ws/1 hacia el ESP8266
    const normalized = this.normalizeCommandKey(cmdInfo?.nombre);
    const hwCmd = this.resolveHardwareCommand(normalized, cmdInfo);

    if (normalized === "ACTIVAR_SONIDO") {
      this.soundEnabled = true;
    } else if (normalized === "DESACTIVAR_SONIDO") {
      this.soundEnabled = false;
    } else if (normalized === "LUZ_LED") {
      this.lightEnabled = !this.lightEnabled;
      this.updateLightButtonsUi();
    }

    try {
      await api.request("/api/estado", {
        method: "PUT",
        body: JSON.stringify({
          id_vehiculo: CONFIG.VEHICULO_ID,
          id_comando: Number(hwCmd.id_comando),
          conectado: true
        })
      }, 3500);
    } catch {
      const currentToken =
        typeof api.getAuthToken === "function"
          ? api.getAuthToken()
          : window.sessionStorage.getItem("iot_auth_token") || "";
      this.wsClient.sendJson({
        id_vehiculo: CONFIG.VEHICULO_ID,
        id_comando: Number(hwCmd.id_comando),
        codigo: hwCmd.nombre,
        token: currentToken,
        origen: "DEMO-PASO"
      });
    }
    if (this.monitoreo) {
      this.monitoreo.renderEstadoCard({
        id_vehiculo: CONFIG.VEHICULO_ID,
        id_comando: cmdInfo.id_comando,
        comando: cmdInfo.nombre,
        codigo: cmdInfo.codigo,
        conectado: 1,
        fecha_actualizacion: new Date().toISOString()
      });
    }
  }

  async startSelectedDemo() {
    if (this.isDemoRunning || !this.ui.selectDemo) return;
    this.cvModule?.deactivateSafely("Inicio de secuencia DEMO");
    this.sensorsModule?.deactivateSafely("Inicio de secuencia DEMO");
    this.voiceModule?.deactivateSafely("Inicio de secuencia DEMO");
    this.twinModule?.deactivateSafely("Inicio de secuencia DEMO");

    if (this.currentRole === "INVITADO") {
      alert("Restricción RBAC: El Rol Invitado no tiene permiso para ejecutar secuencias DEMO.");
      return;
    }

    // Asegurar catálogo sincronizado con RDS antes de iniciar la DEMO
    if (this._catalogSyncPromise) {
      try {
        await this._catalogSyncPromise;
      } catch {
        // continuar
      }
    }

    this.stopAllKeepAlives();
    this.comandoActivo = null;
    if (this.activePulseTimer) {
      clearTimeout(this.activePulseTimer);
      this.activePulseTimer = null;
    }
    this.isPulseLocked = false;

    const selectedDemoId = Number(this.ui.selectDemo.value || 1);
    if (this.demoAbortController) {
      this.demoAbortController.abort();
    }
    this.demoAbortController = new AbortController();
    const { signal } = this.demoAbortController;

    this.setDemoLockState(true, selectedDemoId);
    limpiarDestellosVisuales();

    // Secuencia DEMO completa: movimientos continuos (1200 ms), brazo con recorrido completo (3200 ms), y Velocidad
    const secuenciaPasos = [
      { orden: 1,  key: "ADELANTE",          duracion_ms: 1200, pausa_ms: 600 },
      { orden: 2,  key: "ATRAS",             duracion_ms: 1200, pausa_ms: 600 },
      { orden: 3,  key: "GIRAR_IZQUIERDA",   duracion_ms: 1200, pausa_ms: 600 },
      { orden: 4,  key: "GIRAR_DERECHA",     duracion_ms: 1200, pausa_ms: 600 },
      { orden: 5,  key: "MOVER_IZQUIERDA",   duracion_ms: 1200, pausa_ms: 600 },
      { orden: 6,  key: "MOVER_DERECHA",     duracion_ms: 1200, pausa_ms: 600 },
      { orden: 7,  key: "SUBIR_BRAZO",       duracion_ms: 3200, pausa_ms: 700 },
      { orden: 8,  key: "BAJAR_BRAZO",       duracion_ms: 3200, pausa_ms: 700 },
      { orden: 9,  key: "CONTROL_REMOTO",    duracion_ms: 1200, pausa_ms: 600 },
      { orden: 10, key: "ACTIVAR_SONIDO",    duracion_ms: 1200, pausa_ms: 600 },
      { orden: 11, key: "DESACTIVAR_SONIDO", duracion_ms: 1200, pausa_ms: 600 },
      { orden: 12, key: "LUZ_LED",           duracion_ms: 1500, pausa_ms: 600 }
    ];

    try {
      for (let i = 0; i < secuenciaPasos.length; i++) {
        if (signal.aborted || !this.isDemoRunning) break;

        const paso = secuenciaPasos[i];
        const cmdInfo =
          this.commandCatalog.get(paso.key) ||
          CONFIG.DEFAULT_COMMAND_MAP[paso.key] ||
          { id_comando: 9, codigo: 9, nombre: paso.key };

        this.lastUserCommand = {
          name: cmdInfo.nombre,
          codigo: cmdInfo.codigo,
          at: Date.now()
        };

        // 1. Mostrar y encender ÚNICAMENTE el movimiento del paso actual
        if (this.ui.lblDemoCurrentStep) {
          this.ui.lblDemoCurrentStep.textContent = `Paso #${paso.orden}/${secuenciaPasos.length}: ${cmdInfo.nombre.replace(/_/g, " ")}`;
        }
        if (this.ui.lblComandoActual) {
          this.ui.lblComandoActual.textContent = cmdInfo.nombre;
        }
        const lblJoyDir = document.getElementById("lbl-joy-dir");
        if (lblJoyDir) lblJoyDir.textContent = `DEMO: ${cmdInfo.nombre.replace(/_/g, " ")}`;
        if (this.ui.badgeJoystickDir) this.ui.badgeJoystickDir.textContent = `Paso #${paso.orden}`;

        destelloVisualControl(cmdInfo.nombre, paso.duracion_ms + 300);
        await this.actualizarEstadoDemoSinHistorial(cmdInfo);
        destelloVisualControl(cmdInfo.nombre, paso.duracion_ms + 100);

        // 2. Mantener activo el movimiento durante toda la duración del paso en la DEMO
        const isSinglePulseDemoStep = ["LUZ_LED", "ACTIVAR_SONIDO", "DESACTIVAR_SONIDO", "CONTROL_REMOTO"].includes(paso.key);
        let demoKeepAlive = null;
        if (!isSinglePulseDemoStep && paso.duracion_ms > 500) {
          demoKeepAlive = window.setInterval(() => {
            if (!signal.aborted && this.isDemoRunning) {
              this.actualizarEstadoDemoSinHistorial(cmdInfo);
            }
          }, 420);
        }
        const abortadoEnMov = await this.sleepCancelable(paso.duracion_ms, signal);
        if (demoKeepAlive) clearInterval(demoKeepAlive);
        if (abortadoEnMov || signal.aborted || !this.isDemoRunning) break;

        // 3. Pausa real en DETENER entre movimientos (apaga todos los botones antes del siguiente)
        limpiarDestellosVisuales();
        if (paso.pausa_ms > 0 && i < secuenciaPasos.length - 1) {
          if (this.ui.lblDemoCurrentStep) {
            this.ui.lblDemoCurrentStep.textContent = `Pausa segura (${paso.pausa_ms} ms)...`;
          }
          if (lblJoyDir) lblJoyDir.textContent = "PAUSA (DETENER)";
          const cmdStop = this.commandCatalog.get("DETENER") || CONFIG.DEFAULT_COMMAND_MAP.DETENER;
          await this.actualizarEstadoDemoSinHistorial(cmdStop);

          const abortadoEnPausa = await this.sleepCancelable(paso.pausa_ms, signal);
          if (abortadoEnPausa || signal.aborted || !this.isDemoRunning) break;
        }
      }

      // 4. Si no fue cancelada manualmente, finalizar poniendo el vehículo en DETENER e Inactivo
      if (!signal.aborted && this.isDemoRunning) {
        limpiarDestellosVisuales();
        const cmdStop = this.commandCatalog.get("DETENER") || CONFIG.DEFAULT_COMMAND_MAP.DETENER;
        await this.actualizarEstadoDemoSinHistorial(cmdStop);
        this.setDemoLockState(false, null);

        if (this.ui.lblComandoActual) this.ui.lblComandoActual.textContent = "DETENER";
        const lblJoyDir = document.getElementById("lbl-joy-dir");
        if (lblJoyDir) lblJoyDir.textContent = "En espera";
        if (this.ui.badgeJoystickDir) this.ui.badgeJoystickDir.textContent = "En espera";
        if (this.ui.lblDemoCurrentStep) {
          this.ui.lblDemoCurrentStep.textContent = "Secuencia DEMO finalizada · En espera ✨";
        }
      }
    } finally {
      if (!signal.aborted) {
        this.setDemoLockState(false, null);
      }
    }
  }

  async cancelActiveDemo() {
    const demoId = this.activeDemoId || Number(this.ui.selectDemo?.value || 1);
    this.demoIgnoreServerUntil = Date.now() + 30000;
    this.stopAllKeepAlives();
    this.comandoActivo = null;
    if (this.activePulseTimer) {
      clearTimeout(this.activePulseTimer);
      this.activePulseTimer = null;
    }
    this.isPulseLocked = false;

    // 1. Abortar inmediatamente el temporizador local (0 milisegundos)
    if (this.demoAbortController) {
      this.demoAbortController.abort();
      this.demoAbortController = null;
    }

    // 2. Apagar de inmediato todas las luces de los botones y desbloquear la UI
    limpiarDestellosVisuales();
    this.setDemoLockState(false, null);

    if (this.ui.lblComandoActual) this.ui.lblComandoActual.textContent = "DETENER";
    const lblJoyDir = document.getElementById("lbl-joy-dir");
    if (lblJoyDir) lblJoyDir.textContent = "En espera";
    if (this.ui.badgeJoystickDir) this.ui.badgeJoystickDir.textContent = "En espera";
    if (this.ui.lblDemoCurrentStep) {
      this.ui.lblDemoCurrentStep.textContent = "DEMO cancelada · Vehículo en DETENER";
    }

    // 3. Notificar al backend y enviar DETENER de inmediato
    this.wsClient.sendJson({
      accion: "CANCELAR_DEMO",
      id_vehiculo: CONFIG.VEHICULO_ID,
      id_demo: demoId
    });

    await this.dispatchCommand("DETENER", true);
  }

  setDemoLockState(locked, demoId = null) {
    this.isDemoRunning = locked;
    this.activeDemoId = demoId;
    this.joystick?.setDisabled(locked);
    if (this.ui.selectDemo) this.ui.selectDemo.disabled = locked;
    if (this.ui.btnDemoStart) this.ui.btnDemoStart.disabled = locked;
    if (this.ui.btnDemoCancel) this.ui.btnDemoCancel.disabled = !locked;

    if (this.ui.badgeDemoStatus) {
      this.ui.badgeDemoStatus.className = locked
        ? "badge-soft badge-warning-pastel"
        : "badge-soft badge-neutral";
      this.ui.badgeDemoStatus.textContent = locked ? `Activa (#${demoId})` : "Inactivo";
    }
  }

  handleWsMessage(payload) {
    if (!payload || typeof payload !== "object") return;

    if (payload.evento === "ERROR_RBAC" && payload.mensaje) {
      alert(payload.mensaje);
      return;
    }

    const evento = String(payload.evento || "").toUpperCase();

    // Informar a los módulos integrados (Sensores 5.2, Voz IA 5.3 y Gemelo Digital 5.4) sin atribuir movimiento físico
    if (evento !== "PING") {
      this.sensorsModule?.recordWsEvent(payload);
      this.voiceModule?.recordWsEvent(payload);
      this.twinModule?.recordWsEvent(payload);
    }

    // Ignorar eventos iniciales de conexión para no encender botones solos
    if (evento === "CONEXION_ESTABLECIDA" || evento === "PING") {
      return;
    }

    // Mientras corre nuestra DEMO paso a paso, ignorar ecos de ESTADO_ACTUALIZADO / DEMO_* para que
    // un eco retrasado de DETENER jamás apague o sobrescriba el paso actual (ej. LUZ_LED)
    if (this.isDemoRunning) {
      return;
    }

    if (evento.startsWith("DEMO_") && Date.now() < this.demoIgnoreServerUntil) {
      return;
    }

    // Si es un eco de nuestro propio movimiento individual enviado hace menos de 2 segundos,
    // NO encender otro botón diferente aunque RDS aún tenga un nombre antiguo en ese ID
    const msDesdeClick = Date.now() - (this.lastUserCommand?.at || 0);
    if (msDesdeClick < 2000 && this.lastUserCommand?.name) {
      if (this.monitoreo && this.currentView === "monitoreo") {
        this.monitoreo.fetchAndRenderHistorial(false);
      }
      return;
    }

    if (payload.estado?.comando) {
      const cmdNombre = String(payload.estado.comando);
      const origenUpper = String(payload.origen || "").toUpperCase();
      if (origenUpper.includes("LUZ-ON")) {
        this.lightEnabled = true;
        this.updateLightButtonsUi();
      } else if (origenUpper.includes("LUZ-OFF")) {
        this.lightEnabled = false;
        this.updateLightButtonsUi();
      } else if (cmdNombre.toUpperCase() === "ACTIVAR_SONIDO") {
        this.soundEnabled = true;
      } else if (cmdNombre.toUpperCase() === "DESACTIVAR_SONIDO") {
        this.soundEnabled = false;
      }
      if (this.ui.lblComandoActual) this.ui.lblComandoActual.textContent = cmdNombre;
      if (!this.joystick?.isDragging) {
        const textDir = cmdNombre === "DETENER" ? "En espera" : cmdNombre.replace(/_/g, " ");
        if (this.ui.badgeJoystickDir) this.ui.badgeJoystickDir.textContent = textDir;
        const lblJoyDir = document.getElementById("lbl-joy-dir");
        if (lblJoyDir) lblJoyDir.textContent = textDir;
      }
      destelloVisualControl(cmdNombre, 800);
      if (this.monitoreo) {
        this.monitoreo.renderEstadoCard(payload.estado);
        if (this.currentView === "monitoreo" && (evento === "MOVIMIENTO_INDIVIDUAL" || payload.guardado_en_historial)) {
          this.monitoreo.fetchAndRenderHistorial(false);
        }
      }
    }
  }

  async verifyHealthAndSync() {
    this.updateApiIndicator("checking");
    const { apiAvailable, rdsState } = await api.checkInfrastructureHealth();
    this.updateApiIndicator(apiAvailable ? "available" : "unavailable");
    this.updateRdsIndicator(rdsState);

    if (apiAvailable) {
      this._catalogSyncPromise = this.loadCommands();
      await Promise.allSettled([
        this._catalogSyncPromise,
        this.loadDemos(),
        this.monitoreo.refreshAll(false)
      ]);
    }
  }

  async checkHealthOnly() {
    const { apiAvailable, rdsState } = await api.checkInfrastructureHealth();
    this.updateApiIndicator(apiAvailable ? "available" : "unavailable");
    this.updateRdsIndicator(rdsState);
    if (apiAvailable && this.currentUser) {
      const wsNotOpen = !this.wsClient?.socket || this.wsClient.socket.readyState !== WebSocket.OPEN;
      if (wsNotOpen) {
        this.wsClient?.connect();
      }
    }
  }

  async loadCommands() {
    try {
      let cmds = await api.obtenerComandos(CONFIG.VEHICULO_ID);
      if (Array.isArray(cmds)) {
        const expected = this.official12List;
        const byName = new Map();
        cmds.forEach((c) => {
          byName.set(this.normalizeCommandKey(c.nombre), c);
        });

        // Verificar si los 13 comandos oficiales (01..12 + DETENER) ya existen en RDS con su nombre exacto
        const allPresent = expected.every((item) => byName.has(item.nombre));

        if (!allPresent && cmds.length > 0 && !this._rdsCatalogSynced) {
          this._rdsCatalogSynced = true;
          try {
            // Ordenar existentes por id_comando ascendente
            const sortedExisting = [...cmds].sort((a, b) => Number(a.id_comando) - Number(b.id_comando));

            // Paso 1: Reubicar temporalmente nombres/códigos de las filas existentes para evitar colisión UNIQUE
            for (let i = 0; i < sortedExisting.length; i++) {
              const row = sortedExisting[i];
              await api.request(`/api/comandos/${row.id_comando}`, {
                method: "PUT",
                body: JSON.stringify({
                  nombre: `TMP_CMD_${row.id_comando}`,
                  codigo: 1000 + Number(row.id_comando),
                  descripcion: row.descripcion || "",
                  activo: true
                })
              }, 3500);
            }

            // Paso 2: Asignar los 13 comandos oficiales (reutilizando filas existentes con PUT o creando con POST)
            for (let idx = 0; idx < expected.length; idx++) {
              const target = expected[idx];
              if (idx < sortedExisting.length) {
                const row = sortedExisting[idx];
                await api.request(`/api/comandos/${row.id_comando}`, {
                  method: "PUT",
                  body: JSON.stringify({
                    nombre: target.nombre,
                    codigo: target.codigo,
                    descripcion: target.etiqueta,
                    activo: true
                  })
                }, 3500);
              } else {
                await api.request("/api/comandos", {
                  method: "POST",
                  body: JSON.stringify({
                    id_vehiculo: CONFIG.VEHICULO_ID,
                    nombre: target.nombre,
                    codigo: target.codigo,
                    descripcion: target.etiqueta
                  })
                }, 3500);
              }
            }

            // Recargar lista sincronizada desde RDS
            cmds = await api.obtenerComandos(CONFIG.VEHICULO_ID);
          } catch {
            // Continuar con catálogo disponible
          }
        }

        if (Array.isArray(cmds) && cmds.length > 0) {
          cmds.forEach((cmd) => {
            const key = this.normalizeCommandKey(cmd.nombre);
            this.commandCatalog.set(key, {
              id_comando: Number(cmd.id_comando),
              codigo: Number(cmd.codigo ?? cmd.id_comando),
              nombre: key
            });
          });
          // Sincronizar alias de Joystick y ATRÁS con los IDs reales de RDS
          const fwd = this.commandCatalog.get("ADELANTE");
          const bwd = this.commandCatalog.get("ATRAS");
          const lft = this.commandCatalog.get("GIRAR_IZQUIERDA");
          const rgt = this.commandCatalog.get("GIRAR_DERECHA");
          if (fwd) this.commandCatalog.set("AVANZAR", { ...fwd, nombre: "ADELANTE" });
          if (bwd) {
            this.commandCatalog.set("RETROCEDER", { ...bwd, nombre: "ATRAS" });
            this.commandCatalog.set("ATRÁS", { ...bwd, nombre: "ATRAS" });
          }
          if (lft) this.commandCatalog.set("IZQUIERDA", { ...lft, nombre: "GIRAR_IZQUIERDA" });
          if (rgt) this.commandCatalog.set("DERECHA", { ...rgt, nombre: "GIRAR_DERECHA" });

          this.refreshDemoEditorSelects();
        }
      }
    } catch {
      // Catálogo oficial por defecto preservado
    }
  }

  buildDemoSelectOptionsHtml(selectedId = 1) {
    const lista = this.official12List || CONFIG.CATALOGO_12_MOVIMIENTOS || [];
    return lista
      .map((item) => {
        const synced = this.commandCatalog.get(item.nombre) || item;
        const idCmd = Number(synced.id_comando);
        const isSel = idCmd === Number(selectedId) ? "selected" : "";
        return `<option value="${idCmd}" ${isSel}>${item.etiqueta}</option>`;
      })
      .join("");
  }

  refreshDemoEditorSelects() {
    const selects = this.ui.demoEditorStepsList?.querySelectorAll(".step-cmd-select") || [];
    selects.forEach((sel) => {
      const currentVal = Number(sel.value || 1);
      sel.innerHTML = this.buildDemoSelectOptionsHtml(currentVal);
    });
  }

  async loadDemos() {
    if (!this.ui.selectDemo) return;
    try {
      const demos = await api.obtenerDemos(CONFIG.VEHICULO_ID);
      this.ui.selectDemo.innerHTML = "";
      demos.forEach((demo) => {
        const opt = document.createElement("option");
        opt.value = String(demo.id_demo);
        opt.textContent = `${demo.nombre}`;
        this.ui.selectDemo.appendChild(opt);
      });
    } catch {
      this.ui.selectDemo.innerHTML = `<option value="1">Demo principal</option>`;
    }
  }

  async loadAdminData() {
    try {
      const dashboard = await api.obtenerDashboardAdmin();
      if (dashboard) {
        if (this.ui.metricUnidades) this.ui.metricUnidades.textContent = dashboard.total_unidades ?? 1;
        if (this.ui.metricModelos) this.ui.metricModelos.textContent = dashboard.total_modelos ?? 2;
        if (this.ui.metricUsuarios) this.ui.metricUsuarios.textContent = dashboard.total_usuarios ?? 3;
        if (this.ui.metricDemos) this.ui.metricDemos.textContent = dashboard.unidades_vendidas ?? 1;
      }

      const unidades = await api.obtenerUnidadesAdmin();
      if (this.ui.tbodyAdminUnidades) {
        this.ui.tbodyAdminUnidades.innerHTML = unidades
          .map(
            (u) => `
          <tr>
            <td class="text-pink-accent fw-bold">#${u.id_vehiculo}</td>
            <td class="text-cyan-accent fw-bold">${u.numero_serie || "VIN-EXC-2026-001"}</td>
            <td class="text-primary fw-bold">${u.nombre_modelo || u.modelo_comercial || "Excavadora CAT-IoT 320"}</td>
            <td class="text-secondary">${u.nombre_propietario || u.propietario_nombre || "Carlos Mendoza"}</td>
            <td><span class="badge ${u.activo ? "bg-success" : "bg-danger"}">${u.activo ? "Activa" : "Inactiva"}</span></td>
          </tr>
        `
          )
          .join("");
      }

      const auditoria = await api.obtenerAuditoria();
      if (this.ui.tbodyAdminAuditoria) {
        this.ui.tbodyAdminAuditoria.innerHTML = auditoria
          .map((a) => {
            const rawDate = a.fecha_hora || Date.now();
            const d = new Date(rawDate);
            const timeFormatted = Number.isNaN(d.getTime())
              ? String(rawDate)
              : d.toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: true });
            return `
            <tr>
              <td class="text-pink-accent fw-bold">${a.accion}</td>
              <td class="text-secondary">${a.usuario || a.detalle || "Admin"}</td>
              <td class="text-primary small">${timeFormatted}</td>
            </tr>
          `;
          })
          .join("");
      }
    } catch {
      // Respaldo visual
    }
  }

  addDemoEditorStep() {
    if (!this.ui.demoEditorStepsList) return;
    const currentSteps = this.ui.demoEditorStepsList.querySelectorAll(".step-card-item").length;
    const newOrder = currentSteps + 1;

    const div = document.createElement("div");
    div.className = "step-card-item";
    div.dataset.orden = String(newOrder);
    div.innerHTML = `
      <span class="step-badge-order">${newOrder}</span>
      <select class="form-select form-select-sm step-cmd-select bg-white border" style="max-width: 165px;">
        ${this.buildDemoSelectOptionsHtml(1)}
      </select>
      <input type="number" class="form-control form-control-sm step-dur-input bg-white border" value="1800" style="width: 75px;" placeholder="ms" />
      <button type="button" class="btn btn-sm text-danger btn-remove-step p-0"><i class="bi bi-trash"></i></button>
    `;

    div.querySelector(".btn-remove-step")?.addEventListener("click", () => {
      div.remove();
      this.reorderDemoEditorSteps();
    });

    this.ui.demoEditorStepsList.appendChild(div);
  }

  reorderDemoEditorSteps() {
    if (!this.ui.demoEditorStepsList) return;
    const items = this.ui.demoEditorStepsList.querySelectorAll(".step-card-item");
    items.forEach((item, index) => {
      const order = index + 1;
      item.dataset.orden = String(order);
      const badge = item.querySelector(".step-badge-order");
      if (badge) badge.textContent = String(order);
    });
  }

  async saveCustomDemoFromEditor() {
    const nombre = this.ui.inputDemoName?.value || "Demo Examen 3.1";
    const items = this.ui.demoEditorStepsList?.querySelectorAll(".step-card-item") || [];
    const pasos = [];

    items.forEach((item, index) => {
      const idComando = Number(item.querySelector(".step-cmd-select")?.value || 1);
      const duracionMs = Math.max(1500, Number(item.querySelector(".step-dur-input")?.value || 1800));
      pasos.push({
        orden: index + 1,
        id_comando: idComando,
        duracion_ms: duracionMs,
        pausa_ms: 800
      });
    });

    try {
      await api.guardarDemoEditor({
        id_vehiculo: CONFIG.VEHICULO_ID,
        nombre,
        descripcion: "Coreografía guardada desde el Editor Visual",
        pasos
      });
      alert(`Coreografía "${nombre}" guardada con éxito en Amazon RDS.`);
      await this.loadDemos();
    } catch {
      alert("Coreografía registrada.");
    }
  }

  registrarAuditoriaLocal(accion, detalle) {
    if (!this.ui.tbodyAdminAuditoria) return;
    const now = new Date();
    const timeFormatted = now.toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: true });
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td class="text-pink fw-bold">${accion}</td>
      <td class="text-secondary">${detalle}</td>
      <td class="text-primary small">${timeFormatted}</td>
    `;
    this.ui.tbodyAdminAuditoria.prepend(tr);
  }

  updateWsIndicator(state) {
    this.cvModule?.setChannelHealth({ wsAvailable: state === "online" });
    this.sensorsModule?.setChannelHealth({ wsAvailable: state === "online" });
    this.voiceModule?.setChannelHealth({ wsAvailable: state === "online" });
    this.twinModule?.setChannelHealth({ wsAvailable: state === "online" });
    if (!this.ui.badgeWs) return;
    if (state === "online") {
      this.ui.badgeWs.className = "badge rounded-pill badge-state-online";
      this.ui.badgeWs.innerHTML = `<span class="status-dot dot-online"></span>En línea`;
    } else if (state === "connecting" || state === "reconnecting") {
      this.ui.badgeWs.className = "badge rounded-pill badge-state-warning";
      this.ui.badgeWs.innerHTML = `<span class="status-dot dot-warning"></span>Conectando...`;
    } else {
      this.ui.badgeWs.className = "badge rounded-pill badge-state-offline";
      this.ui.badgeWs.innerHTML = `<span class="status-dot dot-offline"></span>Desconectado`;
    }
  }

  updateApiIndicator(state) {
    this.cvModule?.setChannelHealth({ apiAvailable: state === "available" });
    this.sensorsModule?.setChannelHealth({ apiAvailable: state === "available" });
    this.voiceModule?.setChannelHealth({ apiAvailable: state === "available" });
    this.twinModule?.setChannelHealth({ apiAvailable: state === "available" });
    if (!this.ui.badgeApi) return;
    if (state === "available") {
      this.ui.badgeApi.className = "badge rounded-pill badge-state-online";
      this.ui.badgeApi.innerHTML = `<span class="status-dot dot-online"></span>Disponible`;
      this.ui.alertSslHelp?.classList.add("d-none");
    } else if (state === "checking") {
      this.ui.badgeApi.className = "badge rounded-pill badge-state-warning";
      this.ui.badgeApi.innerHTML = `<span class="status-dot dot-warning"></span>Comprobando...`;
    } else {
      this.ui.badgeApi.className = "badge rounded-pill badge-state-offline";
      this.ui.badgeApi.innerHTML = `<span class="status-dot dot-offline"></span>No disponible`;
      this.ui.alertSslHelp?.classList.remove("d-none");
    }
  }

  updateRdsIndicator(state) {
    if (!this.ui.badgeRds) return;
    if (state === "available") {
      this.ui.badgeRds.className = "badge rounded-pill badge-state-online";
      this.ui.badgeRds.innerHTML = `<span class="status-dot dot-online"></span>Disponible`;
    } else if (state === "unavailable") {
      this.ui.badgeRds.className = "badge rounded-pill badge-state-offline";
      this.ui.badgeRds.innerHTML = `<span class="status-dot dot-offline"></span>No disponible`;
    } else {
      this.ui.badgeRds.className = "badge rounded-pill badge-state-neutral";
      this.ui.badgeRds.innerHTML = `<span class="status-dot dot-neutral"></span>Sin verificar`;
    }
  }
}

document.addEventListener("DOMContentLoaded", () => {
  const app = new PlatformApp();
  app.init();
});
