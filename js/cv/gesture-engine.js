/**
 * @file gesture-engine.js
 * Motor puro de visión por computadora e interpretación geométrica de gestos (21 landmarks).
 *
 * REQUISITOS DE ARQUITECTURA:
 * - 100 % puro y determinista: CERO dependencias de DOM, Canvas, Fetch o WebSocket.
 * - Reutilizable directamente en la aplicación CONTROL sin duplicar lógica.
 * - Calcula vectores muñeca (0) -> MCP medio (9), ángulos articulares de dedos y
 *   distancia pulgar (4) <-> índice (8) normalizada por tamaño de palma.
 * - Soporta calibración de centro/ángulo/escala, zona muerta e histéresis.
 * - Separa estrictamente `handednessScore` (clasificación de lateralidad de MediaPipe)
 *   de `heuristicScore` (indicador heurístico geométrico del gesto).
 */

import { GESTURE_DEFAULTS } from "./config.js?v=10.3";

/**
 * Conexiones anatómicas estándar de MediaPipe Hand Landmarker (21 nodos).
 */
export const HAND_CONNECTIONS = Object.freeze([
  [0, 1], [1, 2], [2, 3], [3, 4],       // Pulgar
  [0, 5], [5, 6], [6, 7], [7, 8],       // Índice
  [5, 9], [9, 10], [10, 11], [11, 12],  // Medio
  [9, 13], [13, 14], [14, 15], [15, 16],// Anular
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20], // Meñique y palma
]);

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function distance2D(a, b) {
  const dx = (b.x ?? 0) - (a.x ?? 0);
  const dy = (b.y ?? 0) - (a.y ?? 0);
  return Math.hypot(dx, dy);
}

export function vector2D(from, to) {
  return {
    x: (to.x ?? 0) - (from.x ?? 0),
    y: (to.y ?? 0) - (from.y ?? 0),
  };
}

/**
 * Calcula el ángulo interior (en grados, 0..180) en el vértice `b` entre `b->a` y `b->c`.
 */
export function angleAtJointDeg(a, b, c) {
  const v1 = vector2D(b, a);
  const v2 = vector2D(b, c);
  const m1 = Math.hypot(v1.x, v1.y);
  const m2 = Math.hypot(v2.x, v2.y);
  if (m1 < 1e-6 || m2 < 1e-6) return 0;
  const cos = clamp((v1.x * v2.x + v1.y * v2.y) / (m1 * m2), -1, 1);
  return (Math.acos(cos) * 180) / Math.PI;
}

/**
 * Diferencia angular normalizada en grados dentro de [-180, 180].
 */
export function normalizeAngleDeltaDeg(angleDeg, refDeg) {
  let diff = (angleDeg - refDeg) % 360;
  if (diff > 180) diff -= 360;
  if (diff < -180) diff += 360;
  return diff;
}

/**
 * Valida que un arreglo tenga exactamente 21 landmarks con coordenadas finitas.
 */
export function isValidLandmarkSet(landmarks) {
  if (!Array.isArray(landmarks) || landmarks.length !== 21) return false;
  for (let i = 0; i < 21; i++) {
    const p = landmarks[i];
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return false;
  }
  return true;
}

/**
 * Normaliza coordenadas al espacio visual del usuario (espejo horizontal cuando `mirroredInput = true`)
 * sin corromper la lateralidad física real de la mano.
 */
export function normalizeHandInput(rawHand, mirroredInput = true) {
  if (!rawHand || !isValidLandmarkSet(rawHand.landmarks)) return null;

  const landmarks = mirroredInput
    ? rawHand.landmarks.map((p) => ({
        x: 1 - p.x,
        y: p.y,
        z: Number.isFinite(p.z) ? p.z : 0,
      }))
    : rawHand.landmarks.map((p) => ({
        x: p.x,
        y: p.y,
        z: Number.isFinite(p.z) ? p.z : 0,
      }));

  // MediaPipe sobre frames crudos de cámara frontal etiqueta la mano izquierda física como "Right"
  // y la mano derecha física como "Left". Al operar en espejo (self-view) se corrige aquí de forma explícita.
  const rawLabel = String(rawHand.handedness || rawHand.categoryName || "").trim().toLowerCase();
  let physicalSide = "UNKNOWN";
  if (rawLabel === "left" || rawLabel === "izquierda") {
    physicalSide = mirroredInput ? "RIGHT" : "LEFT";
  } else if (rawLabel === "right" || rawLabel === "derecha") {
    physicalSide = mirroredInput ? "LEFT" : "RIGHT";
  }

  const handednessScore = Number.isFinite(rawHand.handednessScore)
    ? clamp(rawHand.handednessScore, 0, 1)
    : Number.isFinite(rawHand.score)
      ? clamp(rawHand.score, 0, 1)
      : null;

  return {
    physicalSide,
    handednessScore,
    landmarks,
  };
}

/**
 * Calcula métricas geométricas fundamentales para una mano de 21 landmarks:
 * - Vector muñeca (0) -> MCP medio (9) y su ángulo
 * - Tamaño de palma (dist(0, 9), con piso seguro)
 * - Ángulos articulares (PIP/DIP) y estado extendido/flexionado de cada dedo
 * - Distancia pulgar (4) <-> índice (8) normalizada por tamaño de palma
 */
export function extractHandMetrics(landmarks, thresholds = GESTURE_DEFAULTS) {
  const wrist = landmarks[0];
  const mcpIndex = landmarks[5];
  const mcpMiddle = landmarks[9];
  const mcpPinky = landmarks[17];

  const palmVec = vector2D(wrist, mcpMiddle);
  const palmLength = distance2D(wrist, mcpMiddle);
  const palmWidth = distance2D(mcpIndex, mcpPinky);
  const palmSize = Math.max(palmLength, distance2D(wrist, mcpIndex), 1e-4);
  const palmAngleDeg = (Math.atan2(palmVec.y, palmVec.x) * 180) / Math.PI;

  const evaluateFinger = (mcpIdx, pipIdx, dipIdx, tipIdx) => {
    const pipAngle = angleAtJointDeg(landmarks[mcpIdx], landmarks[pipIdx], landmarks[dipIdx]);
    const dipAngle = angleAtJointDeg(landmarks[pipIdx], landmarks[dipIdx], landmarks[tipIdx]);
    const distTipWrist = distance2D(wrist, landmarks[tipIdx]);
    const distPipWrist = distance2D(wrist, landmarks[pipIdx]);
    const extensionRatio = distTipWrist / Math.max(distPipWrist, 1e-4);

    const extended =
      pipAngle >= thresholds.fingerExtendedAngleDeg &&
      dipAngle >= thresholds.fingerExtendedAngleDeg - 10 &&
      extensionRatio > 1.12;

    const curled =
      pipAngle <= thresholds.fingerCurledAngleDeg ||
      extensionRatio < 0.96;

    return {
      pipAngle: Number(pipAngle.toFixed(1)),
      dipAngle: Number(dipAngle.toFixed(1)),
      extensionRatio: Number(extensionRatio.toFixed(3)),
      extended,
      curled,
    };
  };

  // Pulgar (1-2-3-4): ángulo en IP (3), orientación vertical y separación respecto al centro de palma (9)
  const thumbIpAngle = angleAtJointDeg(landmarks[2], landmarks[3], landmarks[4]);
  const thumbMcpAngle = angleAtJointDeg(landmarks[1], landmarks[2], landmarks[3]);
  const thumbToPalmNorm = distance2D(landmarks[4], mcpMiddle) / palmSize;
  const thumbToIndexMcpNorm = distance2D(landmarks[4], mcpIndex) / palmSize;
  const thumbVec = vector2D(landmarks[2], landmarks[4]);
  const thumbVerticalDelta = thumbVec.y / palmSize; // negativo = pulgar arriba, positivo = pulgar abajo
  const thumbExtended =
    thumbIpAngle >= thresholds.thumbExtendedAngleDeg &&
    (thumbMcpAngle >= thresholds.thumbExtendedAngleDeg - 25 || Math.abs(thumbVerticalDelta) >= 0.45) &&
    thumbToPalmNorm > 0.62 &&
    thumbToIndexMcpNorm > 0.42;
  const thumbCurled = !thumbExtended && (thumbToPalmNorm < 0.6 || thumbIpAngle < 135);

  const fingers = {
    thumb: {
      ipAngle: Number(thumbIpAngle.toFixed(1)),
      mcpAngle: Number(thumbMcpAngle.toFixed(1)),
      thumbToPalmNorm: Number(thumbToPalmNorm.toFixed(3)),
      verticalDelta: Number(thumbVerticalDelta.toFixed(3)),
      extended: thumbExtended,
      curled: thumbCurled,
    },
    index: evaluateFinger(5, 6, 7, 8),
    middle: evaluateFinger(9, 10, 11, 12),
    ring: evaluateFinger(13, 14, 15, 16),
    pinky: evaluateFinger(17, 18, 19, 20),
  };

  const pinchDistRaw = distance2D(landmarks[4], landmarks[8]);
  const pinchRatio = pinchDistRaw / palmSize;

  const fourFingerExtendedCount =
    Number(fingers.index.extended) +
    Number(fingers.middle.extended) +
    Number(fingers.ring.extended) +
    Number(fingers.pinky.extended);

  const fourFingerCurledCount =
    Number(fingers.index.curled) +
    Number(fingers.middle.curled) +
    Number(fingers.ring.curled) +
    Number(fingers.pinky.curled);

  const isFist =
    fourFingerCurledCount === 4 &&
    !fingers.thumb.extended &&
    fourFingerExtendedCount === 0;

  return {
    palmCenter: {
      x: Number(mcpMiddle.x.toFixed(4)),
      y: Number(mcpMiddle.y.toFixed(4)),
      z: Number((mcpMiddle.z ?? 0).toFixed(4)),
    },
    wrist: {
      x: Number(wrist.x.toFixed(4)),
      y: Number(wrist.y.toFixed(4)),
      z: Number((wrist.z ?? 0).toFixed(4)),
    },
    keyCoords: {
      wrist0: { x: Number(wrist.x.toFixed(3)), y: Number(wrist.y.toFixed(3)), z: Number((wrist.z ?? 0).toFixed(3)) },
      thumb4: { x: Number(landmarks[4].x.toFixed(3)), y: Number(landmarks[4].y.toFixed(3)), z: Number((landmarks[4].z ?? 0).toFixed(3)) },
      index8: { x: Number(landmarks[8].x.toFixed(3)), y: Number(landmarks[8].y.toFixed(3)), z: Number((landmarks[8].z ?? 0).toFixed(3)) },
      middleMcp9: { x: Number(mcpMiddle.x.toFixed(3)), y: Number(mcpMiddle.y.toFixed(3)), z: Number((mcpMiddle.z ?? 0).toFixed(3)) },
    },
    palmVector: {
      dx: Number(palmVec.x.toFixed(4)),
      dy: Number(palmVec.y.toFixed(4)),
      angleDeg: Number(palmAngleDeg.toFixed(1)),
    },
    palmSize: Number(palmSize.toFixed(4)),
    palmWidth: Number(palmWidth.toFixed(4)),
    pinchRatio: Number(pinchRatio.toFixed(3)),
    fingers,
    fourFingerExtendedCount,
    fourFingerCurledCount,
    totalExtendedCount: fourFingerExtendedCount + Number(fingers.thumb.extended),
    isFist,
  };
}

function isThumbsUp(metrics) {
  return (
    metrics.fingers.thumb.extended &&
    metrics.fourFingerCurledCount === 4 &&
    metrics.fourFingerExtendedCount === 0 &&
    metrics.fingers.thumb.verticalDelta <= -0.18
  );
}

function isThumbsDown(metrics) {
  return (
    metrics.fingers.thumb.extended &&
    metrics.fourFingerCurledCount === 4 &&
    metrics.fourFingerExtendedCount === 0 &&
    metrics.fingers.thumb.verticalDelta >= 0.18
  );
}

function isOpenFive(metrics) {
  return metrics.fingers.thumb.extended && metrics.fourFingerExtendedCount === 4;
}

/**
 * Motor de gestos con dos manos (100 % puro, sin calibración ni dependencias de DOM/red).
 */
export class GestureEngine {
  constructor(options = {}) {
    this.config = { ...GESTURE_DEFAULTS, ...options };
    this.calibration = {
      calibrated: false,
      neutralAngleDeg: -90,
      neutralCenter: { x: 0.35, y: 0.55 },
      neutralPalmSize: 0.2,
    };
    this.prevLeftCommand = null;
    this.prevRightCommand = null;
  }

  updateThresholds(partial) {
    this.config = { ...this.config, ...partial };
  }

  getThresholds() {
    return { ...this.config };
  }

  getCalibration() {
    return {
      calibrated: this.calibration.calibrated,
      neutralAngleDeg: this.calibration.neutralAngleDeg,
      neutralCenter: { ...this.calibration.neutralCenter },
      neutralPalmSize: this.calibration.neutralPalmSize,
    };
  }

  resetCalibration() {
    this.calibration = {
      calibrated: false,
      neutralAngleDeg: -90,
      neutralCenter: { x: 0.35, y: 0.55 },
      neutralPalmSize: 0.2,
    };
    this.prevLeftCommand = null;
    this.prevRightCommand = null;
    return this.getCalibration();
  }

  /**
   * Calibra el centro neutro, ángulo base (0->9) y tamaño de palma de referencia
   * a partir de la mano izquierda visible (o la primera mano disponible si solo hay una).
   */
  calibrateFromHands(rawHands) {
    if (!Array.isArray(rawHands) || rawHands.length === 0) {
      return { ok: false, reason: "Muestra la mano izquierda abierta en postura neutra para calibrar." };
    }
    const normalized = rawHands
      .map((h) => normalizeHandInput(h, this.config.mirroredInput))
      .filter(Boolean);

    const target = normalized.find((h) => h.physicalSide === "LEFT") || normalized[0];
    if (!target) {
      return { ok: false, reason: "Landmarks inválidos para calibración." };
    }

    const metrics = extractHandMetrics(target.landmarks, this.config);
    this.calibration = {
      calibrated: true,
      neutralAngleDeg: metrics.palmVector.angleDeg,
      neutralCenter: { ...metrics.palmCenter },
      neutralPalmSize: Math.max(metrics.palmSize, 0.05),
    };
    this.prevLeftCommand = null;

    return {
      ok: true,
      calibration: this.getCalibration(),
      sourceHand: target.physicalSide,
    };
  }

  /**
   * Interpreta la mano IZQUIERDA (conducción 01..04 por conteo sencillo de dedos 1–4;
   * independiente de la posición o inclinación de la mano para cero falsos disparos).
   * - Puño cerrado: 13 DETENER
   * - 1 dedo (índice): 01 ADELANTE
   * - 2 dedos (índice + medio): 02 ATRAS
   * - 3 dedos (índice + medio + anular): 03 GIRAR_IZQUIERDA
   * - 4 dedos (4 dedos largos, pulgar guardado): 04 GIRAR_DERECHA
   * - 5 dedos abiertos: NEUTRO / descanso (evita disparos al abrir la mano)
   */
  classifyLeftHand(metrics) {
    const { thumb, index, middle, ring, pinky } = metrics.fingers;

    if (metrics.isFist) {
      this.prevLeftCommand = "DETENER";
      return {
        command: "DETENER",
        gestureLabel: "Puño izquierdo (STOP)",
        status: "PRIORITY_STOP",
        heuristicScore: 0.96,
        metrics,
      };
    }

    // 1 dedo (solo índice arriba; pulgar relajado permitido para máxima comodidad) -> 01 ADELANTE
    if (index.extended && middle.curled && ring.curled && pinky.curled) {
      this.prevLeftCommand = "ADELANTE";
      return {
        command: "ADELANTE",
        gestureLabel: "1 dedo izq. ☝️ (Adelante)",
        status: "ACTIVE",
        heuristicScore: 0.95,
        metrics,
      };
    }

    // 2 dedos (índice + medio en V) -> 02 ATRAS
    if (index.extended && middle.extended && ring.curled && pinky.curled) {
      this.prevLeftCommand = "ATRAS";
      return {
        command: "ATRAS",
        gestureLabel: "2 dedos izq. ✌️ (Atrás)",
        status: "ACTIVE",
        heuristicScore: 0.95,
        metrics,
      };
    }

    // 3 dedos (índice + medio + anular) -> 03 GIRAR_IZQUIERDA
    if (index.extended && middle.extended && ring.extended && pinky.curled) {
      this.prevLeftCommand = "GIRAR_IZQUIERDA";
      return {
        command: "GIRAR_IZQUIERDA",
        gestureLabel: "3 dedos izq. 🤟 (Girar Izquierda)",
        status: "ACTIVE",
        heuristicScore: 0.93,
        metrics,
      };
    }

    // 4 dedos largos (pulgar guardado) -> 04 GIRAR_DERECHA
    if (index.extended && middle.extended && ring.extended && pinky.extended && !thumb.extended) {
      this.prevLeftCommand = "GIRAR_DERECHA";
      return {
        command: "GIRAR_DERECHA",
        gestureLabel: "4 dedos izq. 🖖 (Girar Derecha)",
        status: "ACTIVE",
        heuristicScore: 0.93,
        metrics,
      };
    }

    // 5 dedos abiertos con una sola mano -> NEUTRO (descanso seguro; 5+5 juntas = Velocidad)
    if (isOpenFive(metrics)) {
      this.prevLeftCommand = null;
      return {
        command: null,
        gestureLabel: "Palma abierta izq. (Descanso)",
        status: "NEUTRAL",
        heuristicScore: 0.92,
        metrics,
      };
    }

    if (isThumbsUp(metrics) || isThumbsDown(metrics)) {
      this.prevLeftCommand = null;
      return {
        command: null,
        gestureLabel: isThumbsUp(metrics) ? "Pulgar izq. arriba (esperando der.)" : "Pulgar izq. abajo (esperando der.)",
        status: "NEUTRAL",
        heuristicScore: 0.85,
        metrics,
      };
    }

    this.prevLeftCommand = null;
    return {
      command: null,
      gestureLabel: "Transición de dedos (izq.)",
      status: "AMBIGUOUS",
      heuristicScore: 0.2,
      metrics,
    };
  }

  /**
   * Interpreta la mano DERECHA (brazo, cabina y luz 05..09 por conteo sencillo de dedos + OK;
   * 10, 11 y 12 se activan con AMBAS manos juntas).
   */
  classifyRightHand(metrics) {
    const cfg = this.config;
    const { thumb, index, middle, ring, pinky } = metrics.fingers;

    // 1. Puño cerrado -> DETENER prioritario
    if (metrics.isFist) {
      this.prevRightCommand = "DETENER";
      return {
        command: "DETENER",
        gestureLabel: "Puño derecho (STOP)",
        status: "PRIORITY_STOP",
        heuristicScore: 0.96,
        metrics,
      };
    }

    // 2. Pinza pulgar (4) <-> índice (8) tipo OK 👌 -> 09 LUZ_LED
    const pinchThresh = this.prevRightCommand === "LUZ_LED" ? cfg.pinchExitRatio : cfg.pinchEnterRatio;
    const otherThreeExtended = Number(middle.extended) + Number(ring.extended) + Number(pinky.extended);
    if (metrics.pinchRatio <= pinchThresh && middle.extended && otherThreeExtended >= 2) {
      this.prevRightCommand = "LUZ_LED";
      const margin = clamp(1 - metrics.pinchRatio / cfg.pinchExitRatio, 0.6, 0.98);
      return {
        command: "LUZ_LED",
        gestureLabel: "Seña OK 👌 (Luz / LED)",
        status: "ACTIVE",
        heuristicScore: Number(margin.toFixed(2)),
        metrics,
      };
    }

    // 3. Pulgar arriba/abajo con una sola mano -> espera a la otra mano (10/11 usan AMBAS manos)
    if (isThumbsUp(metrics) || isThumbsDown(metrics)) {
      this.prevRightCommand = null;
      return {
        command: null,
        gestureLabel: isThumbsUp(metrics) ? "Pulgar der. arriba (esperando izq.)" : "Pulgar der. abajo (esperando izq.)",
        status: "NEUTRAL",
        heuristicScore: 0.85,
        metrics,
      };
    }

    // 4. 1 dedo (índice arriba; pulgar relajado permitido) -> 07 SUBIR_BRAZO
    if (index.extended && middle.curled && ring.curled && pinky.curled) {
      this.prevRightCommand = "SUBIR_BRAZO";
      return {
        command: "SUBIR_BRAZO",
        gestureLabel: "1 dedo der. ☝️ (Subir Brazo)",
        status: "ACTIVE",
        heuristicScore: 0.94,
        metrics,
      };
    }

    // 5. 2 dedos (índice + medio en V) -> 08 BAJAR_BRAZO
    if (index.extended && middle.extended && ring.curled && pinky.curled) {
      this.prevRightCommand = "BAJAR_BRAZO";
      return {
        command: "BAJAR_BRAZO",
        gestureLabel: "2 dedos der. ✌️ (Bajar Brazo)",
        status: "ACTIVE",
        heuristicScore: 0.94,
        metrics,
      };
    }

    // 6. 3 dedos (índice + medio + anular) -> 05 MOVER_IZQUIERDA
    if (index.extended && middle.extended && ring.extended && pinky.curled) {
      this.prevRightCommand = "MOVER_IZQUIERDA";
      return {
        command: "MOVER_IZQUIERDA",
        gestureLabel: "3 dedos der. 🤟 (Cabina Izq.)",
        status: "ACTIVE",
        heuristicScore: 0.92,
        metrics,
      };
    }

    // 7. 4 dedos largos sin pulgar -> 06 MOVER_DERECHA
    if (index.extended && middle.extended && ring.extended && pinky.extended && !thumb.extended) {
      this.prevRightCommand = "MOVER_DERECHA";
      return {
        command: "MOVER_DERECHA",
        gestureLabel: "4 dedos der. 🖖 (Cabina Der.)",
        status: "ACTIVE",
        heuristicScore: 0.92,
        metrics,
      };
    }

    // 8. 5 dedos abiertos con una sola mano -> NEUTRO (descanso seguro; 5+5 juntas = Velocidad)
    if (isOpenFive(metrics)) {
      this.prevRightCommand = null;
      return {
        command: null,
        gestureLabel: "Palma abierta der. (Descanso)",
        status: "NEUTRAL",
        heuristicScore: 0.92,
        metrics,
      };
    }

    this.prevRightCommand = null;
    return {
      command: null,
      gestureLabel: "Transición de dedos (der.)",
      status: "AMBIGUOUS",
      heuristicScore: 0.2,
      metrics,
    };
  }

  /**
   * Evalúa un fotograma con 0, 1 o 2 manos y produce una salida determinista independiente de DOM/red.
   *
   * @param {Array<{landmarks: Array<{x:number,y:number,z?:number}>, handedness: string, handednessScore?: number}>} rawHands
   * @returns {{
   *   command: string | null,
   *   status: "NO_HANDS" | "NEUTRAL" | "AMBIGUOUS" | "ACTIVE" | "PRIORITY_STOP" | "CONFLICT",
   *   priorityImmediate: boolean,
   *   gestureLabel: string,
   *   heuristicScore: number,
   *   reason: string,
   *   hands: { LEFT: object | null, RIGHT: object | null }
   * }}
   */
  evaluate(rawHands) {
    if (!Array.isArray(rawHands) || rawHands.length === 0) {
      this.prevLeftCommand = null;
      this.prevRightCommand = null;
      return {
        command: null,
        status: "NO_HANDS",
        priorityImmediate: false,
        gestureLabel: "Sin manos detectadas",
        heuristicScore: 0,
        reason: "Sin manos visibles en el encuadre",
        hands: { LEFT: null, RIGHT: null },
      };
    }

    const normalizedList = rawHands
      .map((h) => normalizeHandInput(h, this.config.mirroredInput))
      .filter(Boolean);

    let leftHand = null;
    let rightHand = null;
    const ignoredHands = [];
    const minPalm = Number(this.config.minPalmSize ?? 0.135);
    const margin = Number(this.config.edgeMargin ?? 0.06);
    const minHandConf = Number(this.config.minHandednessScore ?? 0.78);

    for (const h of normalizedList) {
      if (Number.isFinite(h.handednessScore) && h.handednessScore < minHandConf) {
        continue;
      }
      const metrics = extractHandMetrics(h.landmarks, this.config);
      const pc = metrics.palmCenter;
      const tooFar = minPalm > 0 && metrics.palmSize < minPalm;
      const atEdge =
        margin > 0 &&
        (pc.x < margin || pc.x > 1 - margin || pc.y < margin || pc.y > 1 - margin);

      // Filtro anti-movimientos ajenos: ignora manos de fondo/muy lejanas o cortadas en el borde
      if (tooFar || atEdge) {
        ignoredHands.push({
          physicalSide: h.physicalSide,
          reason: tooFar ? "TOO_FAR" : "AT_EDGE",
          palmSize: metrics.palmSize,
        });
        continue;
      }

      if (h.physicalSide === "LEFT" && !leftHand) {
        leftHand = {
          ...this.classifyLeftHand(metrics),
          physicalSide: "LEFT",
          handednessScore: h.handednessScore,
          landmarks: h.landmarks,
        };
      } else if (h.physicalSide === "RIGHT" && !rightHand) {
        rightHand = {
          ...this.classifyRightHand(metrics),
          physicalSide: "RIGHT",
          handednessScore: h.handednessScore,
          landmarks: h.landmarks,
        };
      }
    }

    if (!leftHand) this.prevLeftCommand = null;
    if (!rightHand) this.prevRightCommand = null;

    const hands = { LEFT: leftHand, RIGHT: rightHand };

    // Si solo había manos lejanas o en el borde, ignorar limpiamente sin disparar comandos
    if (!leftHand && !rightHand && ignoredHands.length > 0) {
      const firstIgnored = ignoredHands[0];
      return {
        command: null,
        status: "NEUTRAL",
        priorityImmediate: false,
        gestureLabel:
          firstIgnored.reason === "TOO_FAR"
            ? "Mano muy lejos (ignorada)"
            : "Mano en el borde (ignorada)",
        heuristicScore: 0,
        reason:
          firstIgnored.reason === "TOO_FAR"
            ? "Filtro anti-movimientos ajenos: acerca tu mano a la cámara"
            : "Filtro anti-movimientos ajenos: centra tu mano dentro del cuadro",
        ignoredHands,
        hands,
      };
    }

    // 1. PRIORIDAD MÁXIMA INMEDIATA: Ambos puños cerrados -> 13 DETENER
    if (leftHand?.metrics?.isFist && rightHand?.metrics?.isFist) {
      return {
        command: "DETENER",
        status: "PRIORITY_STOP",
        priorityImmediate: true,
        gestureLabel: "Ambos puños cerrados ✊✊ (STOP)",
        heuristicScore: 0.99,
        reason: "Paro de emergencia inmediato: ambos puños cerrados",
        hands,
      };
    }

    // 1B. GESTOS DE AMBAS MANOS JUNTAS (10 Sonido ON, 11 Sonido OFF, 12 Velocidad)
    if (leftHand?.metrics && rightHand?.metrics) {
      if (isThumbsUp(leftHand.metrics) && isThumbsUp(rightHand.metrics)) {
        return {
          command: "ACTIVAR_SONIDO",
          status: "ACTIVE",
          priorityImmediate: false,
          gestureLabel: "Ambos pulgares arriba 👍👍 (Sonido ON)",
          heuristicScore: 0.96,
          reason: "Ambas manos: pulgares arriba (Sonido ON)",
          hands,
        };
      }
      if (isThumbsDown(leftHand.metrics) && isThumbsDown(rightHand.metrics)) {
        return {
          command: "DESACTIVAR_SONIDO",
          status: "ACTIVE",
          priorityImmediate: false,
          gestureLabel: "Ambos pulgares abajo 👎👎 (Sonido OFF)",
          heuristicScore: 0.96,
          reason: "Ambas manos: pulgares abajo (Sonido OFF)",
          hands,
        };
      }
      if (isOpenFive(leftHand.metrics) && isOpenFive(rightHand.metrics)) {
        return {
          command: "CONTROL_REMOTO",
          status: "ACTIVE",
          priorityImmediate: false,
          gestureLabel: "Ambas palmas abiertas 🖐️🖐️ (Velocidad)",
          heuristicScore: 0.95,
          reason: "Ambas manos: 5 + 5 dedos abiertos (Velocidad)",
          hands,
        };
      }
    }

    // 2. PRIORIDAD INMEDIATA: Cualquier puño cerrado solicita STOP
    if (leftHand?.status === "PRIORITY_STOP" || rightHand?.status === "PRIORITY_STOP") {
      const src = leftHand?.status === "PRIORITY_STOP" ? leftHand : rightHand;
      return {
        command: "DETENER",
        status: "PRIORITY_STOP",
        priorityImmediate: true,
        gestureLabel: src.gestureLabel,
        heuristicScore: src.heuristicScore,
        reason: `Paro prioritario inmediato (${src.gestureLabel})`,
        hands,
      };
    }

    const leftActive = leftHand?.status === "ACTIVE" && leftHand.command;
    const rightActive = rightHand?.status === "ACTIVE" && rightHand.command;

    // 3. RESOLUCIÓN DE CONFLICTO: Un solo movimiento activo; dos órdenes simultáneas => DETENER inmediato
    if (leftActive && rightActive) {
      return {
        command: "DETENER",
        status: "CONFLICT",
        priorityImmediate: true,
        gestureLabel: `Conflicto: ${leftHand.command} + ${rightHand.command}`,
        heuristicScore: 0.95,
        reason: `Conflicto simultáneo (${leftHand.command} y ${rightHand.command}) resuelto con DETENER`,
        hands,
      };
    }

    // 4. Un único comando activo limpio
    if (leftActive) {
      return {
        command: leftHand.command,
        status: "ACTIVE",
        priorityImmediate: false,
        gestureLabel: leftHand.gestureLabel,
        heuristicScore: leftHand.heuristicScore,
        reason: `Mano izquierda: ${leftHand.gestureLabel}`,
        hands,
      };
    }

    if (rightActive) {
      return {
        command: rightHand.command,
        status: "ACTIVE",
        priorityImmediate: false,
        gestureLabel: rightHand.gestureLabel,
        heuristicScore: rightHand.heuristicScore,
        reason: `Mano derecha: ${rightHand.gestureLabel}`,
        hands,
      };
    }

    // 5. Postura ambigua o zona muerta neutra
    const isAmbiguous = leftHand?.status === "AMBIGUOUS" || rightHand?.status === "AMBIGUOUS";
    return {
      command: null,
      status: isAmbiguous ? "AMBIGUOUS" : "NEUTRAL",
      priorityImmediate: false,
      gestureLabel: isAmbiguous ? "Postura ambigua" : "En zona muerta (Neutro)",
      heuristicScore: isAmbiguous ? 0.2 : 0.9,
      reason: isAmbiguous
        ? "Gesto ambiguo sin coincidencia en catálogo"
        : "Mano en zona muerta calibrada (sin comando)",
      hands,
    };
  }
}

/**
 * Función pura y sin efectos secundarios (Requisito 9.1):
 * Recibe landmarks + lateralidad + configuración/calibración y devuelve un gesto candidato
 * junto con el siguiente estado de histéresis, sin mutar argumentos ni tocar DOM/red.
 *
 * @param {Array<{landmarks: Array<{x:number,y:number,z?:number}>, handedness: string, handednessScore?: number}>} rawHands
 * @param {{ config?: object, calibration?: object, prevLeftCommand?: string|null, prevRightCommand?: string|null }} [options]
 */
export function evaluateGesturePure(rawHands, options = {}) {
  const temp = new GestureEngine(options.config || {});
  if (options.calibration) {
    temp.calibration = {
      calibrated: Boolean(options.calibration.calibrated),
      neutralAngleDeg: Number(options.calibration.neutralAngleDeg ?? -90),
      neutralCenter: {
        x: Number(options.calibration.neutralCenter?.x ?? 0.35),
        y: Number(options.calibration.neutralCenter?.y ?? 0.55),
      },
      neutralPalmSize: Math.max(Number(options.calibration.neutralPalmSize ?? 0.2), 0.05),
    };
  }
  temp.prevLeftCommand = options.prevLeftCommand ?? null;
  temp.prevRightCommand = options.prevRightCommand ?? null;

  const result = temp.evaluate(rawHands);
  return {
    ...result,
    nextState: {
      prevLeftCommand: temp.prevLeftCommand,
      prevRightCommand: temp.prevRightCommand,
    },
  };
}

/**
 * Guía visual interactiva de los 13 movimientos con AMBAS MANOS (sencillos por dedos, sin calibración).
 */
export const GESTURE_COACH_GUIDE = Object.freeze([
  Object.freeze({ id: "01", command: "ADELANTE",          hand: "LEFT",  emoji: "☝️", shortName: "Adelante",       cue: "Mano IZQ.: 1 dedo (índice)" }),
  Object.freeze({ id: "02", command: "ATRAS",             hand: "LEFT",  emoji: "✌️", shortName: "Atrás",          cue: "Mano IZQ.: 2 dedos (en V)" }),
  Object.freeze({ id: "03", command: "GIRAR_IZQUIERDA",   hand: "LEFT",  emoji: "🤟", shortName: "Girar Izq.",     cue: "Mano IZQ.: 3 dedos" }),
  Object.freeze({ id: "04", command: "GIRAR_DERECHA",     hand: "LEFT",  emoji: "🖖", shortName: "Girar Der.",     cue: "Mano IZQ.: 4 dedos (sin pulgar)" }),
  Object.freeze({ id: "05", command: "MOVER_IZQUIERDA",   hand: "RIGHT", emoji: "🤟", shortName: "Cabina Izq.",    cue: "Mano DER.: 3 dedos" }),
  Object.freeze({ id: "06", command: "MOVER_DERECHA",     hand: "RIGHT", emoji: "🖖", shortName: "Cabina Der.",    cue: "Mano DER.: 4 dedos (sin pulgar)" }),
  Object.freeze({ id: "07", command: "SUBIR_BRAZO",       hand: "RIGHT", emoji: "☝️", shortName: "Subir Brazo",    cue: "Mano DER.: 1 dedo (índice)" }),
  Object.freeze({ id: "08", command: "BAJAR_BRAZO",       hand: "RIGHT", emoji: "✌️", shortName: "Bajar Brazo",    cue: "Mano DER.: 2 dedos (en V)" }),
  Object.freeze({ id: "09", command: "LUZ_LED",           hand: "RIGHT", emoji: "👌", shortName: "Luz / LED",      cue: "Mano DER.: seña OK" }),
  Object.freeze({ id: "10", command: "ACTIVAR_SONIDO",    hand: "BOTH",  emoji: "👍👍", shortName: "Sonido ON",    cue: "AMBAS manos: pulgares arriba" }),
  Object.freeze({ id: "11", command: "DESACTIVAR_SONIDO", hand: "BOTH",  emoji: "👎👎", shortName: "Sonido OFF",   cue: "AMBAS manos: pulgares abajo" }),
  Object.freeze({ id: "12", command: "CONTROL_REMOTO",    hand: "BOTH",  emoji: "🖐️🖐️", shortName: "Velocidad",    cue: "AMBAS manos: 5+5 dedos abiertos" }),
  Object.freeze({ id: "13", command: "DETENER",           hand: "STOP",  emoji: "✊✊", shortName: "Detener (STOP)", cue: "Ambos puños (o 1 puño / bajar manos)" }),
]);

/**
 * Genera retroalimentación en tiempo real y en lenguaje claro para saber si estás haciendo bien cada gesto.
 */
export function getCoachFeedback(evalResult, targetCommand = null, thresholds = GESTURE_DEFAULTS, controllerSnap = null) {
  const prog = controllerSnap?.confirmProgress;
  const latched = controllerSnap?.ultimoComandoEnviado;
  const isHoldMode = controllerSnap ? !controllerSnap.latchMode : true;
  const movingFast = Boolean(controllerSnap?.movingTooFast);
  const guideItem = targetCommand ? GESTURE_COACH_GUIDE.find((g) => g.command === targetCommand) : null;

  if (movingFast) {
    return {
      tone: "warn",
      matched: false,
      title: "✋ Quieta medio segundo para iniciar el gesto",
      hint: "Se ignoran movimientos rápidos de las manos; sostén la seña firme 0.5 s.",
    };
  }

  if (evalResult?.ignoredHands?.length > 0 && !evalResult.hands?.LEFT && !evalResult.hands?.RIGHT) {
    const why = evalResult.ignoredHands[0].reason;
    return {
      tone: "warn",
      matched: false,
      title: why === "TOO_FAR" ? "📏 Acerca un poco tu mano" : "🎯 Centra tu mano en el cuadro",
      hint:
        why === "TOO_FAR"
          ? "Manos lejanas o de fondo se ignoran automáticamente."
          : "Mano muy pegada al borde; muévela al centro.",
    };
  }

  // Modo Práctica Guiada
  if (guideItem) {
    const detectedCmd = evalResult?.command || null;
    if (detectedCmd === guideItem.command) {
      if (latched === guideItem.command) {
        return {
          tone: "success",
          matched: true,
          title: `✅ ¡Moviendo! ${guideItem.id} · ${guideItem.shortName} activo`,
          hint: isHoldMode
            ? "Mientras mantengas la seña en tu mano el carrito sigue moviéndose. Baja la mano para detener."
            : "Comando activo y retenido. Haz puño o pulsa DETENER para parar.",
        };
      }
      if (prog?.active && prog.command === guideItem.command) {
        return {
          tone: "confirming",
          matched: true,
          title: `✨ ¡Bien! Mantén ${guideItem.id} · ${guideItem.shortName} (${prog.percent}%)`,
          hint: `Sostén la seña firme (${prog.elapsedMs}/${prog.thresholdMs} ms)...`,
        };
      }
      return {
        tone: "success",
        matched: true,
        title: `✅ ¡Postura correcta para ${guideItem.id} · ${guideItem.shortName}!`,
        hint: "Mantén la seña en tu mano para mover el carrito.",
      };
    }

    const left = evalResult?.hands?.LEFT;
    const right = evalResult?.hands?.RIGHT;

    if (!left && !right) {
      return {
        tone: "guide",
        matched: false,
        title: `🎯 Practicando ${guideItem.id} · ${guideItem.shortName} ${guideItem.emoji}`,
        hint: `${guideItem.cue}. Muestra tu mano frente a la cámara.`,
      };
    }

    if (guideItem.hand === "BOTH") {
      if (!left || !right) {
        return {
          tone: "guide",
          matched: false,
          title: `👐 Muestra AMBAS manos para ${guideItem.id} · ${guideItem.shortName} ${guideItem.emoji}`,
          hint: `${guideItem.cue}. Levanta izquierda y derecha juntas frente a la cámara.`,
        };
      }
      return {
        tone: "guide",
        matched: false,
        title: `🎯 ${guideItem.cue} ${guideItem.emoji}`,
        hint: "Mantén la misma postura con ambas manos juntas medio segundo.",
      };
    }

    if (guideItem.hand === "LEFT") {
      if (!left && right) {
        return {
          tone: "warn",
          matched: false,
          title: `🔄 Usa tu mano IZQUIERDA (${guideItem.id} · ${guideItem.shortName})`,
          hint: `Conducción (01–04) va con mano IZQUIERDA. ${guideItem.cue} (la derecha puede quedar abierta en descanso).`,
        };
      }
      if (left) {
        return {
          tone: "guide",
          matched: false,
          title: `🎯 ${guideItem.cue} ${guideItem.emoji}`,
          hint: `Mano IZQ.: ${left.metrics.fourFingerExtendedCount} dedos largos (${left.gestureLabel}).`,
        };
      }
    }

    if (guideItem.hand === "RIGHT") {
      if (!right && left) {
        return {
          tone: "warn",
          matched: false,
          title: `🔄 Usa tu mano DERECHA (${guideItem.id} · ${guideItem.shortName})`,
          hint: `Brazo, cabina y luz (05–09) van con mano DERECHA. ${guideItem.cue} (la izquierda puede quedar abierta en descanso).`,
        };
      }
      if (right) {
        const m = right.metrics;
        if (guideItem.command === "LUZ_LED") {
          return {
            tone: "guide",
            matched: false,
            title: "👌 Junta pulgar e índice (seña OK)",
            hint: "Mantén estirados los otros 3 dedos (medio, anular y meñique).",
          };
        }
        return {
          tone: "guide",
          matched: false,
          title: `🎯 ${guideItem.cue} ${guideItem.emoji}`,
          hint: `Mano DER.: ${m.fourFingerExtendedCount} dedos largos (${right.gestureLabel}).`,
        };
      }
    }

    return {
      tone: "guide",
      matched: false,
      title: `🎯 Practicando ${guideItem.id} · ${guideItem.shortName} ${guideItem.emoji}`,
      hint: guideItem.cue,
    };
  }

  // Modo Libre
  if (prog?.active && prog.command) {
    const item = GESTURE_COACH_GUIDE.find((g) => g.command === prog.command);
    return {
      tone: prog.isStop ? "warn" : "confirming",
      matched: true,
      title: `${item?.emoji || "✨"} Confirmando ${item ? `${item.id} · ${item.shortName}` : prog.command} (${prog.percent}%)`,
      hint: `Sostén la seña (${prog.elapsedMs}/${prog.thresholdMs} ms)...`,
    };
  }

  if (evalResult?.command) {
    const item = GESTURE_COACH_GUIDE.find((g) => g.command === evalResult.command);
    return {
      tone: "success",
      matched: true,
      title: `🚗 ${latched === evalResult.command ? "MOVIENDO" : "Detectado"}: ${item ? `${item.id} · ${item.shortName} ${item.emoji}` : evalResult.command}`,
      hint:
        latched === evalResult.command
          ? isHoldMode
            ? "Mantén la seña en tu mano para seguir moviendo el carrito; bájala o haz puño para detener."
            : "Comando retenido activo. Haz puño o pulsa DETENER para parar."
          : "Postura reconocida correctamente.",
    };
  }

  return {
    tone: "neutral",
    matched: false,
    title: "👐 Izq. (1–4) conduce · Der. (1–4 / OK) brazo y luz · Ambas (👍👍/👎👎/🖐️🖐️/✊✊) extras y STOP",
    hint:
      latched && latched !== "DETENER"
        ? isHoldMode
          ? `Soltando gesto (${latched}) -> deteniendo carrito...`
          : `Estado retenido: ${latched}. Haz puño o pulsa DETENER para parar.`
        : "Puedes tener ambas manos visibles (palma abierta = descanso). El carrito se mueve mientras mantengas la seña.",
  };
}
