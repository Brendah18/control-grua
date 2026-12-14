/**
 * @file config.js
 * Configuración centralizada del módulo integrado de Voz IA (Práctica 5.3) dentro de EXCAVADORA IOT.
 *
 * SEGURIDAD & SOLID (SRP):
 * - CERO claves de Gemini, Groq, AWS, RDS o contraseñas en el navegador.
 * - Solo HTTPS (o HTTP únicamente en localhost / 127.0.0.1 para el servicio auxiliar local).
 * - Conserva el catálogo oficial de 13 comandos en Amazon RDS sin alterar las 21 APIs.
 */

const VOICE_URL_STORAGE_KEY = "excavadora_voice_ai_url_v1";

export const DEFAULT_AI_BASE_URL = "https://34-196-12-3.sslip.io:8443";
export const LOCAL_AI_BASE_URL = "http://127.0.0.1:8001";

export const ENDPOINTS = Object.freeze({
  AI_INTERPRET: "/voice/interpret",
  AI_HEALTH: "/health",
  AI_DOCS: "/docs",
});

/**
 * Catálogo oficial real de 13 comandos de la excavadora IoT (Amazon RDS).
 */
export const OFFICIAL_CATALOG = Object.freeze([
  Object.freeze({ id_comando: 1,  codigo: 1,  nombre: "ADELANTE",          etiqueta: "01 · ADELANTE",          icono: "⬆️", categoria: "ORUGAS",    discreto: false, ejemplo: "Avanza hacia adelante dos segundos", decir: "«Avanza» · «Adelante 2 s»" }),
  Object.freeze({ id_comando: 2,  codigo: 2,  nombre: "ATRAS",             etiqueta: "02 · ATRÁS",             icono: "⬇️", categoria: "ORUGAS",    discreto: false, ejemplo: "Retrocede en reversa",               decir: "«Atrás» · «Reversa»" }),
  Object.freeze({ id_comando: 3,  codigo: 3,  nombre: "GIRAR_IZQUIERDA",   etiqueta: "03 · GIRAR IZQUIERDA",   icono: "↖️", categoria: "ORUGAS",    discreto: false, ejemplo: "Gira a la izquierda",                decir: "«Gira a la izquierda»" }),
  Object.freeze({ id_comando: 4,  codigo: 4,  nombre: "GIRAR_DERECHA",     etiqueta: "04 · GIRAR DERECHA",     icono: "↗️", categoria: "ORUGAS",    discreto: false, ejemplo: "Gira a la derecha",                  decir: "«Gira a la derecha»" }),
  Object.freeze({ id_comando: 5,  codigo: 5,  nombre: "MOVER_IZQUIERDA",   etiqueta: "05 · CABINA IZQUIERDA",  icono: "↩️", categoria: "CABINA",    discreto: false, ejemplo: "Mueve la cabina a la izquierda",     decir: "«Cabina a la izquierda»" }),
  Object.freeze({ id_comando: 6,  codigo: 6,  nombre: "MOVER_DERECHA",     etiqueta: "06 · CABINA DERECHA",    icono: "↪️", categoria: "CABINA",    discreto: false, ejemplo: "Mueve la cabina a la derecha",       decir: "«Cabina a la derecha»" }),
  Object.freeze({ id_comando: 7,  codigo: 7,  nombre: "SUBIR_BRAZO",       etiqueta: "07 · SUBIR BRAZO",       icono: "🦾", categoria: "BRAZO",     discreto: false, ejemplo: "Sube el brazo",                      decir: "«Sube el brazo / pala»" }),
  Object.freeze({ id_comando: 8,  codigo: 8,  nombre: "BAJAR_BRAZO",       etiqueta: "08 · BAJAR BRAZO",       icono: "⬇️", categoria: "BRAZO",     discreto: false, ejemplo: "Baja la cuchara",                    decir: "«Baja el brazo / cuchara»" }),
  Object.freeze({ id_comando: 9,  codigo: 9,  nombre: "LUZ_LED",           etiqueta: "09 · LUZ / LED",         icono: "💡", categoria: "AUXILIAR",  discreto: true,  ejemplo: "Enciende la luz LED",                decir: "«Enciende / apaga la luz»" }),
  Object.freeze({ id_comando: 10, codigo: 10, nombre: "ACTIVAR_SONIDO",    etiqueta: "10 · ACTIVAR SONIDO",    icono: "🔊", categoria: "AUXILIAR",  discreto: true,  ejemplo: "Activa el sonido",                   decir: "«Activa el sonido»" }),
  Object.freeze({ id_comando: 11, codigo: 11, nombre: "DESACTIVAR_SONIDO", etiqueta: "11 · DESACTIVAR SONIDO", icono: "🔇", categoria: "AUXILIAR",  discreto: true,  ejemplo: "Silencia el sonido",                 decir: "«Desactiva / silencia sonido»" }),
  Object.freeze({ id_comando: 12, codigo: 12, nombre: "CONTROL_REMOTO",    etiqueta: "12 · CONTROL REMOTO",    icono: "⚡", categoria: "AUXILIAR",  discreto: true,  ejemplo: "Cambia la velocidad",                decir: "«Control remoto / velocidad»" }),
  Object.freeze({ id_comando: 13, codigo: 13, nombre: "DETENER",           etiqueta: "13 · DETENER (STOP)",    icono: "🛑", categoria: "SEGURIDAD", discreto: true,  ejemplo: "Detente ahora",                      decir: "«Detente» · «Alto» · «Stop»" }),
]);

export const VOICE_LIMITS = Object.freeze({
  ORIGIN_TAG: "VOZ-IA",
  ORIGIN_STOP_TAG: "PRIORIDAD-DETENER",
  MAX_RECORDING_MS: 8000,
  MIN_RECORDING_MS: 300,
  MAX_AUDIO_BYTES: 2 * 1024 * 1024, // 2 MB
  MIN_AUDIO_BYTES: 256,
  SILENCE_RMS_THRESHOLD: 0.002,
  PROPOSAL_TTL_MS: 20000,
  MIN_COMMAND_DURATION_MS: 500,
  MAX_COMMAND_DURATION_MS: 5000,
  DEFAULT_COMMAND_DURATION_MS: 2200,
  AI_TIMEOUT_MS: 22000,
  HEALTH_POLL_INTERVAL_MS: 15000,
  MAX_CONSOLE_LOGS: 120,
});

export function getCommandByCode(codeName, catalog = OFFICIAL_CATALOG) {
  const clean = String(codeName || "").trim().toUpperCase();
  return catalog.find((item) => String(item.nombre || "").toUpperCase() === clean) || null;
}

export function getCommandById(idComando, catalog = OFFICIAL_CATALOG) {
  const num = Number(idComando);
  if (!Number.isInteger(num)) return null;
  return catalog.find((item) => Number(item.id_comando) === num) || null;
}

export function isValidSecureHttpUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || "").trim());
    if (u.protocol === "https:") return true;
    if (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1")) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function loadVoiceServiceUrl() {
  try {
    const saved = window.localStorage.getItem(VOICE_URL_STORAGE_KEY);
    if (saved && isValidSecureHttpUrl(saved)) {
      return saved.replace(/\/+$/, "");
    }
    // Si estamos corriendo localmente en desarrollo, sugerir localhost:8001 por conveniencia
    const host = window.location?.hostname || "";
    if (host === "localhost" || host === "127.0.0.1") {
      return LOCAL_AI_BASE_URL;
    }
    return DEFAULT_AI_BASE_URL;
  } catch {
    return DEFAULT_AI_BASE_URL;
  }
}

export function saveVoiceServiceUrl(rawUrl) {
  const clean = String(rawUrl || "").trim().replace(/\/+$/, "");
  if (!isValidSecureHttpUrl(clean)) {
    throw new Error("La URL del servicio de Voz IA debe usar HTTPS (o HTTP solo en localhost / 127.0.0.1).");
  }
  try {
    window.localStorage.setItem(VOICE_URL_STORAGE_KEY, clean);
  } catch {
    // ignorar si localStorage está restringido
  }
  return clean;
}
