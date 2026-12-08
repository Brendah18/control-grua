/**
 * @file orientation-engine.js
 * Motor 100 % PURO de interpretación de orientación inercial (alpha, beta, gamma)
 * libre de bloqueo de cardán (gimbal lock) mediante matriz de rotación 3D relativa
 * `R_rel = R_cal^T · R_cur` para la Práctica 5.2 — Electrónica Sensorial para IoT.
 *
 * GARANTÍAS DE ESTABILIDAD:
 * - Cero saltos de 180° al sostener el celular inclinado o vertical (0° a 89°).
 * - Rechazo de picos magnéticos de 1 cuadro (`maxStepDeg`) + suavizado EMA tranquilo (`0.12`).
 * - Zonas muertas amplias (`32°` orugas, `38°` cabina) e histéresis de `12°–14°` sin parpadeos.
 * - Mapeo exacto al hardware físico (`sketch_esp8266_excavadora.ino`) y al Gemelo 3D:
 *   - Beta  (inclinar adelante / atrás)       => `01 ADELANTE` / `02 ATRAS`
 *   - Gamma (inclinar izquierda / derecha)    => `05 MOVER_IZQUIERDA` / `06 MOVER_DERECHA` (Orugas)
 *   - Alpha (rotar horizontal izq. / der.)    => `03 GIRAR_IZQUIERDA` / `04 GIRAR_DERECHA` (Cabina 360°)
 */

import { SENSOR_DEFAULTS } from "./config.js?v=11.0";

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

/**
 * Diferencia angular circular más corta en grados dentro de [-180, 180].
 */
export function circularAngleDeltaDeg(currentDeg, refDeg) {
  let diff = ((currentDeg - refDeg + 540) % 360) - 180;
  if (diff < -180) diff += 360;
  return diff;
}

/**
 * Normaliza beta y gamma al marco de referencia visual de la pantalla (portrait / landscape).
 */
export function normalizeScreenTilt(beta, gamma, screenAngleDeg = 0) {
  const angle = ((Math.round(screenAngleDeg / 90) * 90) % 360 + 360) % 360;
  if (angle === 90) {
    return { beta: -gamma, gamma: beta };
  }
  if (angle === 270) {
    return { beta: gamma, gamma: -beta };
  }
  if (angle === 180) {
    return { beta: -beta, gamma: -gamma };
  }
  return { beta, gamma };
}

/**
 * Proyecta un vector de aceleración en marco dispositivo (ax, ay, az)
 * sobre el eje vertical del mundo (+Z hacia arriba) usando los ángulos Euler W3C (beta, gamma).
 * Vector vertical del mundo en marco dispositivo: (-cos(β)sin(γ), sin(β), cos(β)cos(γ)).
 */
export function projectLinearAccelToWorldZ(accel, angles) {
  const ax = Number(accel?.x ?? 0);
  const ay = Number(accel?.y ?? 0);
  const az = Number(accel?.z ?? 0);
  const b = Number(angles?.beta ?? 0) * DEG2RAD;
  const g = Number(angles?.gamma ?? 0) * DEG2RAD;

  const r31 = -Math.cos(b) * Math.sin(g);
  const r32 = Math.sin(b);
  const r33 = Math.cos(b) * Math.cos(g);

  return r31 * ax + r32 * ay + r33 * az;
}

/**
 * Vector unitario vertical del mundo (+Z tierra) expresado en coordenadas del dispositivo.
 */
export function getWorldUpInDeviceFrame(angles) {
  const b = Number(angles?.beta ?? 0) * DEG2RAD;
  const g = Number(angles?.gamma ?? 0) * DEG2RAD;
  return {
    x: -Math.cos(b) * Math.sin(g),
    y: Math.sin(b),
    z: Math.cos(b) * Math.cos(g),
  };
}

/**
 * Matriz de rotación 3x3 W3C intrínseca Z-X'-Y'' = Rz(alpha) · Rx(beta) · Ry(gamma),
 * ajustada opcionalmente por rotación de pantalla `Rz(-screenAngle)` en marco cuerpo.
 */
export function buildW3CRotationMatrix(alphaDeg, betaDeg, gammaDeg, screenAngleDeg = 0) {
  const a = Number(alphaDeg || 0) * DEG2RAD;
  const b = Number(betaDeg || 0) * DEG2RAD;
  const g = Number(gammaDeg || 0) * DEG2RAD;

  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const cb = Math.cos(b);
  const sb = Math.sin(b);
  const cg = Math.cos(g);
  const sg = Math.sin(g);

  // R = Rz(a) · Rx(b) · Ry(g)
  const r00 = ca * cg - sa * sb * sg;
  const r01 = -sa * cb;
  const r02 = ca * sg + sa * sb * cg;

  const r10 = sa * cg + ca * sb * sg;
  const r11 = ca * cb;
  const r12 = sa * sg - ca * sb * cg;

  const r20 = -cb * sg;
  const r21 = sb;
  const r22 = cb * cg;

  const scr = ((Math.round(Number(screenAngleDeg || 0) / 90) * 90) % 360 + 360) % 360;
  if (scr === 0) {
    return [
      [r00, r01, r02],
      [r10, r11, r12],
      [r20, r21, r22],
    ];
  }

  // Post-multiplicar por Rz(-scr) para alinear ejes locales X/Y con la pantalla visible
  const cs = Math.cos(-scr * DEG2RAD);
  const ss = Math.sin(-scr * DEG2RAD);
  return [
    [r00 * cs + r01 * ss, -r00 * ss + r01 * cs, r02],
    [r10 * cs + r11 * ss, -r10 * ss + r11 * cs, r12],
    [r20 * cs + r21 * ss, -r20 * ss + r21 * cs, r22],
  ];
}

function multiplyTransposeA(A, B) {
  const out = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < 3; i += 1) {
    for (let j = 0; j < 3; j += 1) {
      out[i][j] = A[0][i] * B[0][j] + A[1][i] * B[1][j] + A[2][i] * B[2][j];
    }
  }
  return out;
}

function multiplyMat3(A, B) {
  const out = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < 3; i += 1) {
    for (let j = 0; j < 3; j += 1) {
      out[i][j] = A[i][0] * B[0][j] + A[i][1] * B[1][j] + A[i][2] * B[2][j];
    }
  }
  return out;
}

function rotationZMatrix(angleDeg) {
  const rad = angleDeg * DEG2RAD;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [
    [c, -s, 0],
    [s, c, 0],
    [0, 0, 1],
  ];
}

/**
 * Extrae ángulos relativos (alpha, beta, gamma) en [-180, 180] desde R_rel = R_cal^T · R_cur.
 * Cerca de la postura neutral calibrada R_rel ≈ I (a 90° de cualquier singularidad de cardán).
 */
export function extractRelativeZXYDeg(Rrel) {
  const sb = clamp(Rrel[2][1], -1, 1);
  const beta = Math.asin(sb) * RAD2DEG;
  const gamma = Math.atan2(-Rrel[2][0], Rrel[2][2]) * RAD2DEG;
  const alpha = Math.atan2(-Rrel[0][1], Rrel[1][1]) * RAD2DEG;
  return { alpha, beta, gamma };
}

function sampleToRotationMatrix(sample) {
  const hasRaw = Number.isFinite(sample.rawBeta) && Number.isFinite(sample.rawGamma);
  const b = hasRaw ? sample.rawBeta : sample.beta;
  const g = hasRaw ? sample.rawGamma : sample.gamma;
  const screenAngle = hasRaw ? (sample.screenAngle || 0) : 0;
  return buildW3CRotationMatrix(sample.alpha, b, g, screenAngle);
}

const IDENTITY_MAT3 = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

export class OrientationEngine {
  constructor(overrides = {}) {
    this.config = {
      trackDeadzoneDeg: SENSOR_DEFAULTS.TRACK_DEADZONE_DEG,
      trackExitDeg: SENSOR_DEFAULTS.TRACK_EXIT_DEG,
      cabinDeadzoneDeg: SENSOR_DEFAULTS.CABIN_DEADZONE_DEG,
      cabinExitDeg: SENSOR_DEFAULTS.CABIN_EXIT_DEG,
      emaAlpha: SENSOR_DEFAULTS.ORIENTATION_EMA_ALPHA,
      maxStepDeg: SENSOR_DEFAULTS.ORIENTATION_MAX_STEP_DEG,
      displayFloorDeg: SENSOR_DEFAULTS.ORIENTATION_DISPLAY_FLOOR_DEG,
      conflictMarginDeg: SENSOR_DEFAULTS.CONFLICT_MARGIN_DEG,
      invertBeta: SENSOR_DEFAULTS.INVERT_BETA,
      invertGamma: SENSOR_DEFAULTS.INVERT_GAMMA,
      invertAlpha: SENSOR_DEFAULTS.INVERT_ALPHA,
      ...overrides,
    };

    this.resetCalibration();
    this.resetFilter();
  }

  updateConfig(partial = {}) {
    if (Number.isFinite(partial.trackDeadzoneDeg)) {
      this.config.trackDeadzoneDeg = clamp(partial.trackDeadzoneDeg, 8, 45);
      this.config.trackExitDeg = Math.max(4, Number((this.config.trackDeadzoneDeg * 0.625).toFixed(1)));
    }
    if (Number.isFinite(partial.trackExitDeg)) {
      this.config.trackExitDeg = clamp(partial.trackExitDeg, 4, this.config.trackDeadzoneDeg);
    }
    if (Number.isFinite(partial.cabinDeadzoneDeg)) {
      this.config.cabinDeadzoneDeg = clamp(partial.cabinDeadzoneDeg, 10, 55);
      this.config.cabinExitDeg = Math.max(6, Number((this.config.cabinDeadzoneDeg * 0.63).toFixed(1)));
    }
    if (Number.isFinite(partial.cabinExitDeg)) {
      this.config.cabinExitDeg = clamp(partial.cabinExitDeg, 6, this.config.cabinDeadzoneDeg);
    }
    if (Number.isFinite(partial.emaAlpha)) {
      this.config.emaAlpha = clamp(partial.emaAlpha, 0.05, 1.0);
    }
    if (typeof partial.invertBeta === "boolean") this.config.invertBeta = partial.invertBeta;
    if (typeof partial.invertGamma === "boolean") this.config.invertGamma = partial.invertGamma;
    if (typeof partial.invertAlpha === "boolean") this.config.invertAlpha = partial.invertAlpha;
    return { ...this.config };
  }

  getConfig() {
    return { ...this.config };
  }

  resetFilter() {
    this.filteredRel = null;
    this.lastRawSample = null;
    this.prevCommand = null;
  }

  resetCalibration() {
    this.calibration = {
      calibrated: false,
      alpha0: 0,
      beta0: 0,
      gamma0: 0,
    };
    this.calMatrix = IDENTITY_MAT3;
    this.filteredRel = null;
    this.prevCommand = null;
    return this.getCalibration();
  }

  getCalibration() {
    return { ...this.calibration };
  }

  /**
   * Captura la postura neutral actual del teléfono en cualquier ángulo (plano, 45° o vertical 85°)
   * como matriz de referencia 3D exacta (`R_cal`) y pone los deltas relativos en (0°, 0°, 0°).
   */
  calibrate(sample) {
    if (
      !sample ||
      !Number.isFinite(sample.alpha) ||
      !Number.isFinite(sample.beta) ||
      !Number.isFinite(sample.gamma)
    ) {
      return { ok: false, reason: "Lectura de orientación inválida o ausente para calibrar." };
    }

    const normAlpha = ((sample.alpha % 360) + 360) % 360;
    this.calMatrix = sampleToRotationMatrix(sample);
    this.calibration = {
      calibrated: true,
      alpha0: normAlpha,
      beta0: sample.beta,
      gamma0: sample.gamma,
    };
    this.filteredRel = { alpha: 0, beta: 0, gamma: 0 };
    this.prevCommand = null;

    return { ok: true, calibration: this.getCalibration() };
  }

  /**
   * Recentra únicamente el giro horizontal (alpha) tras una sacudida vertical para que
   * un giro leve de muñeca al sacudir no dispare la cabina al volver a neutral.
   */
  recenterAlphaOnly() {
    if (!this.calibration.calibrated || !this.filteredRel) return;
    const residualAlpha = this.filteredRel.alpha;
    if (Math.abs(residualAlpha) < 1) return;
    this.calMatrix = multiplyMat3(this.calMatrix, rotationZMatrix(residualAlpha));
    this.calibration.alpha0 = (((this.calibration.alpha0 + residualAlpha) % 360) + 360) % 360;
    this.filteredRel.alpha = 0;
  }

  /**
   * Evalúa una muestra `{ alpha, beta, gamma }` aplicando:
   * 1) Rotación 3D relativa `R_rel = R_cal^T · R_cur` (0° de bloqueo de cardán).
   * 2) Rechazo de picos magnéticos de 1 cuadro + EMA suave (`0.12`).
   * 3) Zonas muertas amplias (`32°` orugas, `38°` cabina) + histéresis (`12°–14°`) + enclavamiento estable.
   */
  evaluate(sample) {
    if (
      !sample ||
      !Number.isFinite(sample.alpha) ||
      !Number.isFinite(sample.beta) ||
      !Number.isFinite(sample.gamma)
    ) {
      this.prevCommand = null;
      return {
        command: null,
        status: "NO_DATA",
        priorityImmediate: false,
        isNeutral: false,
        gestureLabel: "Sin lecturas de orientación",
        reason: "Valores alpha/beta/gamma nulos o inválidos",
        raw: null,
        relative: { alpha: 0, beta: 0, gamma: 0 },
      };
    }

    // 1. Matriz de rotación relativa exacta respecto a la postura calibrada
    const curMat = sampleToRotationMatrix(sample);
    const calMat = this.calibration.calibrated
      ? this.calMatrix
      : buildW3CRotationMatrix(this.calibration.alpha0, this.calibration.beta0, this.calibration.gamma0, 0);
    const relMat = multiplyTransposeA(calMat, curMat);
    const instantRel = extractRelativeZXYDeg(relMat);

    // 2. Filtro anti-picos (slew clamp) + EMA tranquilo sobre los ángulos relativos continuos
    const isDesktopSim = sample.source === "desktop-sim";
    const k = isDesktopSim ? 0.45 : this.config.emaAlpha;
    const useSlewClamp = !isDesktopSim && k < 0.95;
    const maxStep = this.config.maxStepDeg;

    if (!this.filteredRel || k >= 0.999) {
      this.filteredRel = {
        alpha: instantRel.alpha,
        beta: instantRel.beta,
        gamma: instantRel.gamma,
      };
    } else {
      let da = circularAngleDeltaDeg(instantRel.alpha, this.filteredRel.alpha);
      let db = instantRel.beta - this.filteredRel.beta;
      let dg = instantRel.gamma - this.filteredRel.gamma;

      if (useSlewClamp) {
        da = clamp(da, -maxStep, maxStep);
        db = clamp(db, -maxStep, maxStep);
        dg = clamp(dg, -maxStep, maxStep);
      }

      this.filteredRel.alpha = circularAngleDeltaDeg(this.filteredRel.alpha + k * da, 0);
      this.filteredRel.beta = clamp(this.filteredRel.beta + k * db, -180, 180);
      this.filteredRel.gamma = clamp(this.filteredRel.gamma + k * dg, -180, 180);
    }

    const signBeta = this.config.invertBeta ? -1 : 1;
    const signGamma = this.config.invertGamma ? -1 : 1;
    const signAlpha = this.config.invertAlpha ? -1 : 1;

    const floor = this.config.displayFloorDeg;
    const cleanZero = (v) => (Math.abs(v) < floor ? 0 : v);

    const relAlpha = cleanZero(this.filteredRel.alpha * signAlpha);
    const relBeta = cleanZero(this.filteredRel.beta * signBeta);
    const relGamma = cleanZero(this.filteredRel.gamma * signGamma);

    const relative = {
      alpha: Number(relAlpha.toFixed(1)),
      beta: Number(relBeta.toFixed(1)),
      gamma: Number(relGamma.toFixed(1)),
    };

    const raw = {
      alpha: Number((((sample.alpha % 360) + 360) % 360).toFixed(1)),
      beta: Number(sample.beta.toFixed(1)),
      gamma: Number(sample.gamma.toFixed(1)),
    };

    // 3. Evaluación con zona muerta amplia e histéresis por eje (mapeo real hardware + Gemelo 3D)
    const cfg = this.config;
    const betaFwdThresh = this.prevCommand === "ADELANTE" ? cfg.trackExitDeg : cfg.trackDeadzoneDeg;
    const betaBwdThresh = this.prevCommand === "ATRAS" ? cfg.trackExitDeg : cfg.trackDeadzoneDeg;
    const gammaLeftThresh = this.prevCommand === "MOVER_IZQUIERDA" ? cfg.trackExitDeg : cfg.trackDeadzoneDeg;
    const gammaRightThresh = this.prevCommand === "MOVER_DERECHA" ? cfg.trackExitDeg : cfg.trackDeadzoneDeg;
    const alphaLeftThresh = this.prevCommand === "GIRAR_IZQUIERDA" ? cfg.cabinExitDeg : cfg.cabinDeadzoneDeg;
    const alphaRightThresh = this.prevCommand === "GIRAR_DERECHA" ? cfg.cabinExitDeg : cfg.cabinDeadzoneDeg;

    const activeAxes = [];

    // Beta relativo: inclinar hacia adelante => 01 ADELANTE, hacia atrás => 02 ATRAS
    if (relBeta <= -betaFwdThresh) {
      activeAxes.push({
        axis: "BETA",
        command: "ADELANTE",
        excess: Math.abs(relBeta) - betaFwdThresh,
        magnitude: Math.abs(relBeta),
        label: `Inclinar adelante (Δβ ${relative.beta}°) → Avanzar`,
      });
    } else if (relBeta >= betaBwdThresh) {
      activeAxes.push({
        axis: "BETA",
        command: "ATRAS",
        excess: Math.abs(relBeta) - betaBwdThresh,
        magnitude: Math.abs(relBeta),
        label: `Inclinar atrás (Δβ +${relative.beta}°) → Retroceder`,
      });
    }

    // Gamma relativo: inclinar izquierda / derecha => giro de ORUGAS (05 MOVER_IZQUIERDA / 06 MOVER_DERECHA)
    if (relGamma <= -gammaLeftThresh) {
      activeAxes.push({
        axis: "GAMMA",
        command: "MOVER_IZQUIERDA",
        excess: Math.abs(relGamma) - gammaLeftThresh,
        magnitude: Math.abs(relGamma),
        label: `Inclinar izquierda (Δγ ${relative.gamma}°) → Orugas Izq.`,
      });
    } else if (relGamma >= gammaRightThresh) {
      activeAxes.push({
        axis: "GAMMA",
        command: "MOVER_DERECHA",
        excess: Math.abs(relGamma) - gammaRightThresh,
        magnitude: Math.abs(relGamma),
        label: `Inclinar derecha (Δγ +${relative.gamma}°) → Orugas Der.`,
      });
    }

    // Alpha relativo: rotar horizontalmente => giro de CABINA 360° (03 GIRAR_IZQUIERDA / 04 GIRAR_DERECHA)
    if (relAlpha >= alphaLeftThresh) {
      activeAxes.push({
        axis: "ALPHA",
        command: "GIRAR_IZQUIERDA",
        excess: Math.abs(relAlpha) - alphaLeftThresh,
        magnitude: Math.abs(relAlpha),
        label: `Rotar izquierda (Δα +${relative.alpha}°) → Cabina Izq.`,
      });
    } else if (relAlpha <= -alphaRightThresh) {
      activeAxes.push({
        axis: "ALPHA",
        command: "GIRAR_DERECHA",
        excess: Math.abs(relAlpha) - alphaRightThresh,
        magnitude: Math.abs(relAlpha),
        label: `Rotar derecha (Δα ${relative.alpha}°) → Cabina Der.`,
      });
    }

    // 4. Resolución tranquila y estable cuando 2+ ejes superan umbral
    if (activeAxes.length > 1) {
      activeAxes.sort((a, b) => b.excess - a.excess);
      const first = activeAxes[0];
      const second = activeAxes[1];

      const onlyGammaAndAlpha =
        activeAxes.length === 2 &&
        ((first.axis === "GAMMA" && second.axis === "ALPHA") ||
          (first.axis === "ALPHA" && second.axis === "GAMMA"));

      // Si ya hay un comando enclavado y sigue firme, no brincar por un ligero movimiento lateral
      const latched = activeAxes.find((a) => a.command === this.prevCommand);
      const strongTieConflict =
        !onlyGammaAndAlpha &&
        first.excess >= 8 &&
        second.excess >= 8 &&
        first.excess - second.excess < cfg.conflictMarginDeg;

      if (strongTieConflict) {
        const names = activeAxes.map((a) => a.command).join(" + ");
        this.prevCommand = "DETENER";
        return {
          command: "DETENER",
          status: "CONFLICT",
          priorityImmediate: true,
          isNeutral: false,
          gestureLabel: `Conflicto multi-eje (${names}) → DETENER`,
          reason: `Conflicto simultáneo fuerte en ${activeAxes.length} ejes (${names}) resuelto con STOP`,
          raw,
          relative,
        };
      }

      const winner =
        latched && latched.excess >= 4 && first.excess - latched.excess < 16
          ? latched
          : first;

      this.prevCommand = winner.command;
      return {
        command: winner.command,
        status: "ACTIVE",
        priorityImmediate: false,
        isNeutral: false,
        gestureLabel: winner.label,
        reason: winner.label,
        raw,
        relative,
      };
    }

    // 5. Un único eje activo limpio
    if (activeAxes.length === 1) {
      const chosen = activeAxes[0];
      this.prevCommand = chosen.command;
      return {
        command: chosen.command,
        status: "ACTIVE",
        priorityImmediate: false,
        isNeutral: false,
        gestureLabel: chosen.label,
        reason: chosen.label,
        raw,
        relative,
      };
    }

    // 6. Postura neutral dentro de zona muerta amplia (32° orugas / 38° cabina)
    this.prevCommand = null;
    return {
      command: null,
      status: "NEUTRAL",
      priorityImmediate: false,
      isNeutral: true,
      gestureLabel: "Neutral (zona muerta segura)",
      reason: "Teléfono en zona muerta neutral",
      raw,
      relative,
    };
  }
}

/**
 * Función pura sin efectos secundarios para pruebas o integración externa.
 */
export function evaluateOrientationPure(sample, options = {}) {
  const engine = new OrientationEngine({ emaAlpha: 1.0, ...(options.config || {}) });
  if (options.calibration) {
    if (options.calibration.calibrated) {
      engine.calibrate({
        alpha: Number(options.calibration.alpha0 ?? 0),
        beta: Number(options.calibration.beta0 ?? 0),
        gamma: Number(options.calibration.gamma0 ?? 0),
      });
    } else {
      engine.calibration = {
        calibrated: false,
        alpha0: Number(options.calibration.alpha0 ?? 0),
        beta0: Number(options.calibration.beta0 ?? 0),
        gamma0: Number(options.calibration.gamma0 ?? 0),
      };
    }
  }
  engine.prevCommand = options.prevCommand ?? null;
  const result = engine.evaluate(sample);
  return { ...result, nextPrevCommand: engine.prevCommand };
}

/**
 * Los 9 movimientos exactos de la guía visual de la Práctica 5.2 (alineados 1:1 con hardware + Gemelo 3D).
 */
export const SENSOR_MOVEMENT_CARDS = Object.freeze([
  Object.freeze({ id: "01", command: "ADELANTE",        emoji: "⬆️", title: "Avanzar",       move: "Inclinar hacia adelante",   sensor: "Beta (β)" }),
  Object.freeze({ id: "02", command: "ATRAS",           emoji: "⬇️", title: "Retroceder",    move: "Inclinar hacia atrás",      sensor: "Beta (β)" }),
  Object.freeze({ id: "05", command: "MOVER_IZQUIERDA", emoji: "⬅️", title: "Orugas Izq.",   move: "Inclinar a la izquierda",   sensor: "Gamma (γ)" }),
  Object.freeze({ id: "06", command: "MOVER_DERECHA",   emoji: "➡️", title: "Orugas Der.",   move: "Inclinar a la derecha",     sensor: "Gamma (γ)" }),
  Object.freeze({ id: "03", command: "GIRAR_IZQUIERDA", emoji: "↩️", title: "Cabina Izq.",   move: "Rotar a la izquierda",      sensor: "Alpha (α)" }),
  Object.freeze({ id: "04", command: "GIRAR_DERECHA",   emoji: "↪️", title: "Cabina Der.",   move: "Rotar a la derecha",        sensor: "Alpha (α)" }),
  Object.freeze({ id: "07", command: "SUBIR_BRAZO",     emoji: "🔼", title: "Subir la pala", move: "Sacudir hacia arriba",      sensor: "Acel. ↑" }),
  Object.freeze({ id: "08", command: "BAJAR_BRAZO",     emoji: "🔽", title: "Bajar la pala", move: "Sacudir hacia abajo",       sensor: "Acel. ↓" }),
  Object.freeze({ id: "13", command: "DETENER",         emoji: "🛑", title: "Detener",       move: "Regresar a neutral",        sensor: "Neutral / STOP" }),
]);
