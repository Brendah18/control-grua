/**
 * @file excavator-kinematics.js
 * Motor cinemático 100 % puro (sin DOM, sin Three.js) para el Gemelo Digital 1:64 "970 TRUCK".
 *
 * RESPONSABILIDADES (SRP):
 * - Integrar desplazamiento diferencial de orugas (vL, vR -> x, z, yawChasis) sin deriva numérica.
 * - Integrar rotación continua 360° de la plataforma/cabina (`yawPlataforma`).
 * - Interpolar la cadena articulada coordinada (`boomPitch`, `stickPitch`, `bucketPitch`) para 07/08
 *   y admitir control individual por articulación para validación de Fase 1.
 * - Calcular Cinemática Directa (FK) de todos los pivotes reales y longitudes exactas de pistones.
 * - Garantizar anti-interpenetración estricta contra plano suelo (Y >= 0.001 m) y límites mecánicos.
 */

import {
  ARM_CYCLE_KEYFRAMES,
  DIMS_MM,
  JOINT_LIMITS,
  KINEMATIC_SPEEDS,
  MM,
} from "./twin-specs.js";

export function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

export function normalizeAngle(rad) {
  let a = Number(rad) || 0;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function rot2D(x, y, rad) {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return {
    x: x * c - y * s,
    y: x * s + y * c,
  };
}

/**
 * Interpola linealmente una pose articular válida a lo largo del ciclo de excavación [0..1].
 */
export function sampleCoordinatedArm(progress) {
  const t = clamp(Number(progress) || 0, 0, 1);
  const frames = ARM_CYCLE_KEYFRAMES;
  if (t <= frames[0].t) {
    return {
      boomPitch: frames[0].boomPitch,
      stickPitch: frames[0].stickPitch,
      bucketPitch: frames[0].bucketPitch,
    };
  }
  for (let i = 0; i < frames.length - 1; i += 1) {
    const a = frames[i];
    const b = frames[i + 1];
    if (t >= a.t && t <= b.t) {
      const span = Math.max(1e-6, b.t - a.t);
      const u = (t - a.t) / span;
      // Suavizado hermite sutil para transiciones mecánicas limpias
      const s = u * u * (3 - 2 * u);
      return {
        boomPitch: a.boomPitch + (b.boomPitch - a.boomPitch) * s,
        stickPitch: a.stickPitch + (b.stickPitch - a.stickPitch) * s,
        bucketPitch: a.bucketPitch + (b.bucketPitch - a.bucketPitch) * s,
      };
    }
  }
  const last = frames[frames.length - 1];
  return {
    boomPitch: last.boomPitch,
    stickPitch: last.stickPitch,
    bucketPitch: last.bucketPitch,
  };
}

/**
 * Cinemática Directa (FK) exacta en el plano lateral del brazo (coordenadas relativas a la plataforma
 * y transformadas al mundo) para verificar pivotes, puntas de dientes y longitudes de pistones.
 */
export function computeArmForwardKinematics({
  boomPitch,
  stickPitch,
  bucketPitch,
  x = 0,
  z = 0,
  yawChasis = 0,
  yawPlataforma = 0,
}) {
  const slewY = DIMS_MM.SLEW_RING_TOP_Y * MM;
  const bpLocal = {
    x: DIMS_MM.BOOM_PIVOT_X * MM,
    y: DIMS_MM.BOOM_PIVOT_Y * MM,
    z: DIMS_MM.BOOM_PIVOT_Z * MM,
  };

  // 1. Pasador boom -> stick (en plano XY de plataforma)
  const boomTipRel = rot2D(DIMS_MM.BOOM_TIP_X * MM, DIMS_MM.BOOM_TIP_Y * MM, boomPitch);
  const stickPivotPlat = {
    x: bpLocal.x + boomTipRel.x,
    y: bpLocal.y + boomTipRel.y,
    z: bpLocal.z,
  };

  // 2. Pasador stick -> cucharón
  const stickWorldPitch = boomPitch + stickPitch;
  const stickTipRel = rot2D(0, -DIMS_MM.STICK_LEN * MM, stickWorldPitch);
  const bucketPivotPlat = {
    x: stickPivotPlat.x + stickTipRel.x,
    y: stickPivotPlat.y + stickTipRel.y,
    z: bpLocal.z,
  };

  // 3. Puntas de los 5 dientes (orientados hacia la cabina, -X local) y talón inferior del cucharón
  const bucketWorldPitch = stickWorldPitch + bucketPitch;
  const teethRel = rot2D(-DIMS_MM.BUCKET_DEPTH * MM, -0.009, bucketWorldPitch);
  const heelRel = rot2D(0.008, -DIMS_MM.BUCKET_HEIGHT * MM * 0.90, bucketWorldPitch);

  const teethPlat = {
    x: bucketPivotPlat.x + teethRel.x,
    y: bucketPivotPlat.y + teethRel.y,
    z: bpLocal.z,
  };
  const heelPlat = {
    x: bucketPivotPlat.x + heelRel.x,
    y: bucketPivotPlat.y + heelRel.y,
    z: bpLocal.z,
  };

  // 4. Anclajes reales de pistones hidráulicos y sus longitudes instantáneas
  const boomCylBase = { x: DIMS_MM.BOOM_CYL_BASE_X * MM, y: DIMS_MM.BOOM_CYL_BASE_Y * MM };
  const boomCylRodRel = rot2D(DIMS_MM.BOOM_CYL_ROD_X * MM, DIMS_MM.BOOM_CYL_ROD_Y * MM, boomPitch);
  const boomCylRod = { x: bpLocal.x + boomCylRodRel.x, y: bpLocal.y + boomCylRodRel.y };

  const stickCylBaseRel = rot2D(DIMS_MM.STICK_CYL_BASE_X * MM, DIMS_MM.STICK_CYL_BASE_Y * MM, boomPitch);
  const stickCylBase = { x: bpLocal.x + stickCylBaseRel.x, y: bpLocal.y + stickCylBaseRel.y };
  const stickCylRodRel = rot2D(DIMS_MM.STICK_CYL_ROD_X * MM, DIMS_MM.STICK_CYL_ROD_Y * MM, stickWorldPitch);
  const stickCylRod = { x: stickPivotPlat.x + stickCylRodRel.x, y: stickPivotPlat.y + stickCylRodRel.y };

  const dist2D = (p, q) => Math.hypot(q.x - p.x, q.y - p.y);

  // Transformación de plataforma al mundo (rotación Y = totalYaw)
  const totalYaw = normalizeAngle(yawChasis + yawPlataforma);
  const cy = Math.cos(totalYaw);
  const sy = Math.sin(totalYaw);
  const toWorld = (p) => ({
    x: x + p.x * cy + p.z * sy,
    y: slewY + p.y,
    z: z - p.x * sy + p.z * cy,
  });

  const worldBoomPivot = toWorld(bpLocal);
  const worldStickPivot = toWorld(stickPivotPlat);
  const worldBucketPivot = toWorld(bucketPivotPlat);
  const worldTeeth = toWorld(teethPlat);
  const worldHeel = toWorld(heelPlat);

  const minBucketY = Math.min(worldBucketPivot.y, worldTeeth.y, worldHeel.y);
  // Verificación de despeje respecto al frente de la cabina (en coordenadas locales de plataforma)
  const cabFrontX = 0.024;
  const clearsChassis = bucketPivotPlat.x > cabFrontX + 0.008 || bucketPivotPlat.y > 0.025;

  return {
    totalYaw,
    pivots: {
      boom: worldBoomPivot,
      stick: worldStickPivot,
      bucket: worldBucketPivot,
      teeth: worldTeeth,
      heel: worldHeel,
    },
    pistons: {
      boomLengthM: dist2D(boomCylBase, boomCylRod),
      stickLengthM: dist2D(stickCylBase, stickCylRod),
    },
    clearances: {
      minBucketYM: minBucketY,
      aboveGround: minBucketY >= 0.0005,
      clearsChassis,
      reachForwardM: Math.max(teethPlat.x, bucketPivotPlat.x) + 0.038, // desde contrapeso trasero (-38 mm)
    },
  };
}

/**
 * Motor cinemático de estado determinista para el Gemelo Digital 1:64 "970 TRUCK".
 */
export class ExcavatorKinematics {
  constructor() {
    this.speedConfig = {
      linearTrackMps: KINEMATIC_SPEEDS.LINEAR_TRACK_MPS,
      diffTurnRadPs: KINEMATIC_SPEEDS.DIFF_TURN_RADPS,
      cabYawRadPs: KINEMATIC_SPEEDS.CAB_YAW_RADPS,
      armCyclePerSec: KINEMATIC_SPEEDS.ARM_CYCLE_PER_SEC,
    };
    this.reset();
  }

  /**
   * Permite calibrar velocidades reales con mediciones seguras (acotadas para evitar inestabilidad).
   */
  setSpeedCalibration({ linearTrackMps, diffTurnRadPs, cabYawRadPs, armCyclePerSec } = {}) {
    if (Number.isFinite(Number(linearTrackMps))) {
      this.speedConfig.linearTrackMps = clamp(Number(linearTrackMps), 0.015, 0.16);
    }
    if (Number.isFinite(Number(diffTurnRadPs))) {
      this.speedConfig.diffTurnRadPs = clamp(Number(diffTurnRadPs), 0.3, 2.5);
    }
    if (Number.isFinite(Number(cabYawRadPs))) {
      this.speedConfig.cabYawRadPs = clamp(Number(cabYawRadPs), 0.3, 2.8);
    }
    if (Number.isFinite(Number(armCyclePerSec))) {
      this.speedConfig.armCyclePerSec = clamp(Number(armCyclePerSec), 0.12, 0.85);
    }
    return { ...this.speedConfig };
  }

  reset() {
    this.x = 0;
    this.z = 0;
    this.yawChasis = 0;
    this.yawPlataforma = JOINT_LIMITS.yawPlataforma.initial;

    this.armProgress = 0.52;
    const pose0 = sampleCoordinatedArm(this.armProgress);
    this.boomPitch = pose0.boomPitch;
    this.stickPitch = pose0.stickPitch;
    this.bucketPitch = pose0.bucketPitch;

    this.trackLeftPhase = 0;  // metros acumulados de rodadura izquierda
    this.trackRightPhase = 0; // metros acumulados de rodadura derecha

    // Estados auxiliares sincronizados con ESP8266 (arrancan encendidos igual que el .ino)
    this.ledOn = true;
    this.soundOn = true;
    this.highSpeed = false;

    // Comando activo acotado
    this.activeCommand = "DETENER";
    this.remainingMs = 0;
    this.manualTrackVelL = 0;
    this.manualTrackVelR = 0;
  }

  /**
   * Establece una pose articular directa (usada en la Fase 1 para inspección individual de pivotes)
   * aplicando límites mecánicos y guardia anti-interpenetración contra el suelo.
   */
  setJointAngles({ yawChasis, yawPlataforma, boomPitch, stickPitch, bucketPitch } = {}) {
    if (Number.isFinite(yawChasis)) this.yawChasis = normalizeAngle(yawChasis);
    if (Number.isFinite(yawPlataforma)) this.yawPlataforma = normalizeAngle(yawPlataforma);

    const prevBoom = this.boomPitch;
    const prevStick = this.stickPitch;
    const prevBucket = this.bucketPitch;

    if (Number.isFinite(boomPitch)) {
      this.boomPitch = clamp(boomPitch, JOINT_LIMITS.boomPitch.min, JOINT_LIMITS.boomPitch.max);
    }
    if (Number.isFinite(stickPitch)) {
      this.stickPitch = clamp(stickPitch, JOINT_LIMITS.stickPitch.min, JOINT_LIMITS.stickPitch.max);
    }
    if (Number.isFinite(bucketPitch)) {
      this.bucketPitch = clamp(bucketPitch, JOINT_LIMITS.bucketPitch.min, JOINT_LIMITS.bucketPitch.max);
    }

    // Guardia anti-interpenetración: si el cucharón baja del suelo (Y < 0.001 m), elevar boom lo mínimo necesario
    const fk = this.getForwardKinematics();
    if (fk.clearances.minBucketYM < 0.001) {
      let safeBoom = this.boomPitch;
      let fixed = false;
      for (let i = 0; i < 24; i += 1) {
        safeBoom = clamp(safeBoom + 0.035, JOINT_LIMITS.boomPitch.min, JOINT_LIMITS.boomPitch.max);
        const testFk = computeArmForwardKinematics({
          boomPitch: safeBoom,
          stickPitch: this.stickPitch,
          bucketPitch: this.bucketPitch,
          x: this.x,
          z: this.z,
          yawChasis: this.yawChasis,
          yawPlataforma: this.yawPlataforma,
        });
        if (testFk.clearances.minBucketYM >= 0.001) {
          this.boomPitch = safeBoom;
          fixed = true;
          break;
        }
      }
      if (!fixed) {
        this.boomPitch = prevBoom;
        this.stickPitch = prevStick;
        this.bucketPitch = prevBucket;
      }
    }
    return this.getPose();
  }

  /**
   * Ajusta el avance del ciclo coordinado del brazo [0..1].
   */
  setArmProgress(progress) {
    this.armProgress = clamp(Number(progress) || 0, 0, 1);
    const sampled = sampleCoordinatedArm(this.armProgress);
    return this.setJointAngles(sampled);
  }

  /**
   * Aplica un comando oficial del catálogo de 13 comandos con duración acotada (0..5000 ms).
   */
  applyCommand(rawCommand, { durationMs = 950, origen = "" } = {}) {
    const cmd = String(rawCommand || "DETENER").trim().toUpperCase().replace(/\s+/g, "_");
    const origenUpper = String(origen || "").toUpperCase();
    const safeDur = clamp(Number.isFinite(Number(durationMs)) ? Number(durationMs) : 950, 0, 5000);

    if (cmd === "DETENER" || cmd === "STOP") {
      this.activeCommand = "DETENER";
      this.remainingMs = 0;
      return this.getPose();
    }

    if (cmd === "LUZ_LED") {
      if (origenUpper.includes("LUZ-ON")) this.ledOn = true;
      else if (origenUpper.includes("LUZ-OFF")) this.ledOn = false;
      else this.ledOn = !this.ledOn;
      return this.getPose();
    }

    if (cmd === "ACTIVAR_SONIDO") {
      this.soundOn = true;
      return this.getPose();
    }

    if (cmd === "DESACTIVAR_SONIDO") {
      this.soundOn = false;
      return this.getPose();
    }

    if (cmd === "CONTROL_REMOTO") {
      this.highSpeed = !this.highSpeed;
      return this.getPose();
    }

    // Comandos continuos acotados (01..08)
    const validContinuous = new Set([
      "ADELANTE",
      "ATRAS",
      "GIRAR_IZQUIERDA",
      "GIRAR_DERECHA",
      "MOVER_IZQUIERDA",
      "MOVER_DERECHA",
      "SUBIR_BRAZO",
      "BAJAR_BRAZO",
    ]);

    if (!validContinuous.has(cmd)) {
      return this.getPose();
    }

    this.activeCommand = cmd;
    this.remainingMs = safeDur > 0 ? safeDur : 950;
    return this.getPose();
  }

  /**
   * Parada prioritaria inmediata: cancela movimiento continuo y limpia velocidades sin deriva.
   */
  emergencyStop() {
    this.activeCommand = "DETENER";
    this.remainingMs = 0;
    this.manualTrackVelL = 0;
    this.manualTrackVelR = 0;
    return this.getPose();
  }

  /**
   * Avanza la simulación cinemática un paso `dtSec` acotado (<= MAX_DT_SEC).
   */
  step(rawDtSec) {
    const dt = clamp(Number(rawDtSec) || 0, 0, KINEMATIC_SPEEDS.MAX_DT_SEC);
    if (dt <= 0) return this.getPose();

    const speedMult = this.highSpeed ? KINEMATIC_SPEEDS.HIGH_SPEED_MULTIPLIER : 1.0;
    let cmd = this.activeCommand;

    if (cmd !== "DETENER" && this.remainingMs > 0) {
      this.remainingMs = Math.max(0, this.remainingMs - dt * 1000);
      if (this.remainingMs === 0) {
        this.activeCommand = "DETENER";
      }
    } else if (cmd !== "DETENER" && this.remainingMs <= 0) {
      cmd = "DETENER";
      this.activeCommand = "DETENER";
    }

    // Velocidades lineales independientes de oruga izquierda y derecha (m/s)
    let vL = this.manualTrackVelL;
    let vR = this.manualTrackVelR;
    const vLin = this.speedConfig.linearTrackMps * speedMult;
    const trackSpan = DIMS_MM.TRACK_CENTER_SPACING * MM;
    const vTurnTrack = (this.speedConfig.diffTurnRadPs * speedMult * trackSpan) / 2;

    if (cmd === "ADELANTE") {
      vL = vLin;
      vR = vLin;
    } else if (cmd === "ATRAS") {
      vL = -vLin;
      vR = -vLin;
    } else if (cmd === "MOVER_IZQUIERDA") {
      // Giro diferencial del chasis hacia la izquierda (oruga izq atrás, der adelante)
      vL = -vTurnTrack;
      vR = vTurnTrack;
    } else if (cmd === "MOVER_DERECHA") {
      // Giro diferencial del chasis hacia la derecha (oruga izq adelante, der atrás)
      vL = vTurnTrack;
      vR = -vTurnTrack;
    }

    // Cinemática diferencial exacta (integración por punto medio para evitar deriva)
    if (Math.abs(vL) > 1e-6 || Math.abs(vR) > 1e-6) {
      const vCenter = (vL + vR) * 0.5;
      const omega = (vR - vL) / trackSpan; // +omega -> giro antihorario (izquierda)
      const midYaw = this.yawChasis + omega * dt * 0.5;

      const nextX = this.x + vCenter * Math.cos(midYaw) * dt;
      const nextZ = this.z - vCenter * Math.sin(midYaw) * dt;
      const limit = JOINT_LIMITS.arenaLimitM;

      this.x = clamp(nextX, -limit, limit);
      this.z = clamp(nextZ, -limit, limit);
      this.yawChasis = normalizeAngle(this.yawChasis + omega * dt);

      // Fases independientes de cada oruga (módulo perímetro para evitar overflow numérico)
      const trackPerim = 2 * (DIMS_MM.WHEEL_CENTER_X * 2 * MM) + 2 * Math.PI * (DIMS_MM.WHEEL_RADIUS * MM);
      this.trackLeftPhase = ((this.trackLeftPhase + vL * dt) % trackPerim + trackPerim) % trackPerim;
      this.trackRightPhase = ((this.trackRightPhase + vR * dt) % trackPerim + trackPerim) % trackPerim;
    }

    // Rotación 360° de cabina / plataforma giratoria (03/04)
    if (cmd === "GIRAR_IZQUIERDA") {
      this.yawPlataforma = normalizeAngle(this.yawPlataforma + this.speedConfig.cabYawRadPs * speedMult * dt);
    } else if (cmd === "GIRAR_DERECHA") {
      this.yawPlataforma = normalizeAngle(this.yawPlataforma - this.speedConfig.cabYawRadPs * speedMult * dt);
    }

    // Articulación coordinada realista del brazo (07/08)
    if (cmd === "SUBIR_BRAZO") {
      this.setArmProgress(this.armProgress + this.speedConfig.armCyclePerSec * speedMult * dt);
    } else if (cmd === "BAJAR_BRAZO") {
      this.setArmProgress(this.armProgress - this.speedConfig.armCyclePerSec * speedMult * dt);
    }

    return this.getPose();
  }

  getForwardKinematics() {
    return computeArmForwardKinematics({
      boomPitch: this.boomPitch,
      stickPitch: this.stickPitch,
      bucketPitch: this.bucketPitch,
      x: this.x,
      z: this.z,
      yawChasis: this.yawChasis,
      yawPlataforma: this.yawPlataforma,
    });
  }

  getPose() {
    return {
      x: this.x,
      z: this.z,
      yawChasis: this.yawChasis,
      yawPlataforma: this.yawPlataforma,
      boomPitch: this.boomPitch,
      stickPitch: this.stickPitch,
      bucketPitch: this.bucketPitch,
      armProgress: this.armProgress,
      trackLeftPhase: this.trackLeftPhase,
      trackRightPhase: this.trackRightPhase,
      ledOn: this.ledOn,
      soundOn: this.soundOn,
      highSpeed: this.highSpeed,
      activeCommand: this.activeCommand,
      remainingMs: Math.round(this.remainingMs),
      fk: this.getForwardKinematics(),
    };
  }
}
