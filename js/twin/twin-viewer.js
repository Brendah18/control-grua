/**
 * @file twin-viewer.js
 * Visor 3D PBR de estudio pastel con cielo degradado, plano de coordenadas
 * métricas 1:1 en centímetros, ejes 3D (X/Y/Z), estela de recorrido, indicadores 3D de acción
 * en tiempo real y destellos de estrellas pastel ✨ (Three.js + OrbitControls + GLTF).
 */

import * as THREE from "three";
import { OrbitControls } from "three/addons/OrbitControls.js";
import { GLTFLoader } from "three/addons/GLTFLoader.js";
import { GLTFExporter } from "three/addons/GLTFExporter.js";
import { buildExcavator970Model } from "./excavator-model-970.js";
import { createMetricFloorTexture } from "./excavator-textures.js";
import { ExcavatorKinematics } from "./excavator-kinematics.js";
import { KINEMATIC_SPEEDS } from "./twin-specs.js";

export const CAMERA_PRESETS = Object.freeze({
  iso:    Object.freeze({ label: "3/4 Referencia", pos: [0.228, 0.165, -0.238], target: [0.018, 0.056, 0.0] }),
  front:  Object.freeze({ label: "Frontal",        pos: [0.305, 0.068,  0.000], target: [0.020, 0.052, 0.0] }),
  back:   Object.freeze({ label: "Trasera",        pos: [-0.255, 0.068, 0.000], target: [0.005, 0.048, 0.0] }),
  left:   Object.freeze({ label: "Lateral Izq.",   pos: [0.028, 0.054, -0.255], target: [0.028, 0.048, 0.0] }),
  right:  Object.freeze({ label: "Lateral Der.",   pos: [0.028, 0.054,  0.255], target: [0.028, 0.048, 0.0] }),
  top:    Object.freeze({ label: "Superior",       pos: [0.028, 0.300, -0.001], target: [0.028, 0.020, 0.0] }),
  bottom: Object.freeze({ label: "Inferior",       pos: [0.022, -0.185, -0.020], target: [0.018, 0.018, 0.0] }),
});

const PASTEL_SPARKLE_COLORS = [
  new THREE.Color(0xec4899), // rosa brillante
  new THREE.Color(0xa855f7), // lila mágico
  new THREE.Color(0x38bdf8), // azul cielo
  new THREE.Color(0xf59e0b), // dorado destello
  new THREE.Color(0x10b981), // menta suave
];

function createStarSparkleTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");

  const rad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  rad.addColorStop(0, "rgba(255, 255, 255, 1)");
  rad.addColorStop(0.32, "rgba(255, 255, 255, 0.92)");
  rad.addColorStop(0.68, "rgba(255, 255, 255, 0.36)");
  rad.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, 64, 64);

  ctx.fillStyle = "rgba(255, 255, 255, 1)";
  ctx.beginPath();
  ctx.moveTo(32, 2);
  ctx.quadraticCurveTo(35, 29, 62, 32);
  ctx.quadraticCurveTo(35, 35, 32, 62);
  ctx.quadraticCurveTo(29, 35, 2, 32);
  ctx.quadraticCurveTo(29, 29, 32, 2);
  ctx.closePath();
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createTextSprite(text, bgColor, textColor = "#ffffff") {
  const canvas = document.createElement("canvas");
  canvas.width = 160;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = bgColor;
  ctx.beginPath();
  ctx.roundRect(8, 10, 144, 44, 22);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.9)";
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.fillStyle = textColor;
  ctx.font = "900 24px 'Segoe UI', Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 80, 33);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.036, 0.015, 1);
  sprite.renderOrder = 12;
  return { sprite, tex, mat };
}

/**
 * Domo de cielo degradado pastel (rosa perla en horizonte -> lavanda -> cielo suave).
 */
function createPastelSkyDome() {
  const canvas = document.createElement("canvas");
  canvas.width = 16;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0.0, "#dbeafe"); // cielo pastel arriba
  grad.addColorStop(0.45, "#f3e8ff"); // lavanda suave
  grad.addColorStop(0.70, "#ffe4f2"); // rosa nube en horizonte
  grad.addColorStop(1.0, "#fdf2f8");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 16, 256);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const geo = new THREE.SphereGeometry(2.2, 24, 16);
  const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, depthWrite: false });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "cielo_pastel";
  return { mesh, tex, geo, mat };
}

/**
 * Ejes de coordenadas 3D (X rosa, Y menta, Z cielo) en el origen (0, 0, 0) para nunca perderse.
 */
function createCoordinateAxes3D() {
  const group = new THREE.Group();
  group.name = "ejes_coordenadas_3d";
  const disposables = [];

  const len = 0.095;
  const axes = [
    { dir: new THREE.Vector3(1, 0, 0), color: 0xec4899, label: "+X Frente", bg: "#ec4899" },
    { dir: new THREE.Vector3(0, 1, 0), color: 0x10b981, label: "+Y Alto", bg: "#10b981" },
    { dir: new THREE.Vector3(0, 0, 1), color: 0x0ea5e9, label: "+Z Der.", bg: "#0ea5e9" },
  ];

  for (const ax of axes) {
    const arrow = new THREE.ArrowHelper(ax.dir, new THREE.Vector3(0, 0.002, 0), len, ax.color, 0.015, 0.009);
    group.add(arrow);
    const badge = createTextSprite(ax.label, ax.bg);
    badge.sprite.position.copy(ax.dir).multiplyScalar(len + 0.018);
    badge.sprite.position.y += 0.008;
    group.add(badge.sprite);
    disposables.push(badge);
  }

  return {
    group,
    dispose() {
      for (const b of disposables) {
        b.tex.dispose();
        b.mat.dispose();
      }
    },
  };
}

/**
 * Indicadores 3D luminosos sobre la excavadora para que SIEMPRE sea evidente qué movimiento hace:
 * - Flecha luminosa frontal/trasera en ADELANTE / ATRAS
 * - Aro giratorio lila en GIRAR_IZQUIERDA / GIRAR_DERECHA (Cabina 360°)
 * - Flechas opuestas en orugas en MOVER_IZQUIERDA / MOVER_DERECHA
 * - Flecha vertical rosa + línea de altura Y al suelo en SUBIR_BRAZO / BAJAR_BRAZO
 */
class ActionFeedback3D {
  constructor(scene) {
    this.group = new THREE.Group();
    this.group.name = "indicadores_accion_3d";
    scene.add(this.group);

    // 1. Flecha direccional de avance/reversa sobre el piso
    this.driveArrow = new THREE.Group();
    const coneMat = new THREE.MeshBasicMaterial({ color: 0xec4899, transparent: true, opacity: 0.9 });
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.003, 0.010), coneMat);
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.013, 0.020, 4), coneMat);
    head.rotation.z = -Math.PI / 2;
    head.position.x = 0.022;
    this.driveArrow.add(shaft, head);
    this.driveArrow.visible = false;
    this.group.add(this.driveArrow);

    // 2. Aro giratorio lila alrededor de la cabina para 03/04 (Cabina 360°)
    this.cabSpinGroup = new THREE.Group();
    const arcGeo = new THREE.TorusGeometry(0.046, 0.0024, 10, 40, Math.PI * 1.45);
    const arcMat = new THREE.MeshBasicMaterial({
      color: 0xa855f7,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
    });
    const arcMesh = new THREE.Mesh(arcGeo, arcMat);
    arcMesh.rotation.x = Math.PI / 2;
    const spinTip = new THREE.Mesh(new THREE.ConeGeometry(0.007, 0.014, 8), arcMat);
    spinTip.position.set(0.046, 0, 0);
    spinTip.rotation.x = -Math.PI / 2;
    this.cabSpinGroup.add(arcMesh, spinTip);
    this.cabSpinGroup.visible = false;
    this.group.add(this.cabSpinGroup);

    // 3. Flechas opuestas en orugas para 05/06 (Giro diferencial)
    this.trackTurnGroup = new THREE.Group();
    const turnMat = new THREE.MeshBasicMaterial({ color: 0x0ea5e9, transparent: true, opacity: 0.92 });
    this.turnArrowL = new THREE.Mesh(new THREE.ConeGeometry(0.009, 0.022, 6), turnMat);
    this.turnArrowL.position.set(0, 0.014, -0.036);
    this.turnArrowR = new THREE.Mesh(new THREE.ConeGeometry(0.009, 0.022, 6), turnMat);
    this.turnArrowR.position.set(0, 0.014, 0.036);
    this.trackTurnGroup.add(this.turnArrowL, this.turnArrowR);
    this.trackTurnGroup.visible = false;
    this.group.add(this.trackTurnGroup);

    // 4. Flecha vertical + láser de altura Y bajo la punta del cucharón (07/08)
    this.armArrow = new THREE.Group();
    const armMat = new THREE.MeshBasicMaterial({ color: 0xf43f5e, transparent: true, opacity: 0.92 });
    const armStem = new THREE.Mesh(new THREE.CylinderGeometry(0.0022, 0.0022, 0.024, 10), armMat);
    const armHead = new THREE.Mesh(new THREE.ConeGeometry(0.008, 0.015, 8), armMat);
    armHead.position.y = 0.018;
    this.armArrow.add(armStem, armHead);
    this.armArrow.visible = false;
    this.group.add(this.armArrow);

    // Línea vertical suave proyectando la punta del cucharón sobre el plano de coordenadas (Y -> 0)
    const dropPositions = new Float32Array([0, 0, 0, 0, 0.02, 0]);
    this.dropGeo = new THREE.BufferGeometry();
    this.dropGeo.setAttribute("position", new THREE.BufferAttribute(dropPositions, 3));
    this.dropLine = new THREE.Line(
      this.dropGeo,
      new THREE.LineBasicMaterial({ color: 0xec4899, transparent: true, opacity: 0.65 })
    );
    this.dropDot = new THREE.Mesh(
      new THREE.RingGeometry(0.004, 0.007, 18),
      new THREE.MeshBasicMaterial({ color: 0xec4899, side: THREE.DoubleSide, transparent: true, opacity: 0.8 })
    );
    this.dropDot.rotation.x = -Math.PI / 2;
    this.dropDot.position.y = 0.0014;
    this.group.add(this.dropLine, this.dropDot);

    this._t = 0;
  }

  update(dt, pose) {
    this._t += dt;
    const cmd = pose?.activeCommand || "DETENER";
    const cx = pose?.x || 0;
    const cz = pose?.z || 0;
    const yawC = pose?.yawChasis || 0;

    // Proyección vertical constante de la punta del cucharón sobre el suelo (muestra X/Z y altura Y)
    const tip = pose?.fk?.pivots?.teeth;
    if (tip) {
      const arr = this.dropGeo.attributes.position.array;
      arr[0] = tip.x; arr[1] = 0.0015; arr[2] = tip.z;
      arr[3] = tip.x; arr[4] = tip.y;  arr[5] = tip.z;
      this.dropGeo.attributes.position.needsUpdate = true;
      this.dropDot.position.set(tip.x, 0.0014, tip.z);
    }

    this.driveArrow.visible = false;
    this.cabSpinGroup.visible = false;
    this.trackTurnGroup.visible = false;
    this.armArrow.visible = false;

    const pulse = Math.sin(this._t * 9) * 0.007;

    if (cmd === "ADELANTE" || cmd === "ATRAS") {
      const sign = cmd === "ADELANTE" ? 1 : -1;
      const dist = 0.068 + pulse;
      this.driveArrow.visible = true;
      this.driveArrow.position.set(
        cx + Math.cos(yawC) * dist * sign,
        0.005,
        cz - Math.sin(yawC) * dist * sign
      );
      this.driveArrow.rotation.y = yawC + (sign === 1 ? 0 : Math.PI);
    } else if (cmd === "GIRAR_IZQUIERDA" || cmd === "GIRAR_DERECHA") {
      const dir = cmd === "GIRAR_IZQUIERDA" ? 1 : -1;
      this.cabSpinGroup.visible = true;
      this.cabSpinGroup.position.set(cx, 0.030, cz);
      this.cabSpinGroup.rotation.y += dt * 4.5 * dir;
      this.cabSpinGroup.scale.set(1, 1, dir);
    } else if (cmd === "MOVER_IZQUIERDA" || cmd === "MOVER_DERECHA") {
      const leftTurn = cmd === "MOVER_IZQUIERDA";
      this.trackTurnGroup.visible = true;
      this.trackTurnGroup.position.set(cx, 0, cz);
      this.trackTurnGroup.rotation.y = yawC;
      // En giro izquierda: oruga izq va hacia atrás (-X), der va hacia adelante (+X)
      this.turnArrowL.rotation.z = leftTurn ? Math.PI / 2 : -Math.PI / 2;
      this.turnArrowR.rotation.z = leftTurn ? -Math.PI / 2 : Math.PI / 2;
      this.turnArrowL.position.x = (leftTurn ? -1 : 1) * (0.010 + pulse);
      this.turnArrowR.position.x = (leftTurn ? 1 : -1) * (0.010 + pulse);
    } else if ((cmd === "SUBIR_BRAZO" || cmd === "BAJAR_BRAZO") && tip) {
      const up = cmd === "SUBIR_BRAZO";
      this.armArrow.visible = true;
      this.armArrow.position.set(tip.x, Math.max(0.025, tip.y + 0.026 + pulse), tip.z);
      this.armArrow.rotation.z = up ? 0 : Math.PI;
    }
  }

  dispose() {
    this.group.traverse((o) => {
      if (o.isMesh || o.isLine) {
        o.geometry?.dispose();
        o.material?.dispose();
      }
    });
  }
}

/**
 * Sistema de destellos pastel 3D ✨ (estrellas flotantes + ráfagas al ejecutar comandos + aro luminoso).
 */
class PastelSparkleSystem {
  constructor(scene) {
    this.scene = scene;
    this.enabled = true;
    this.starTex = createStarSparkleTexture();

    this.ambientCount = 38;
    this.ambientSeeds = [];
    const ambPos = new Float32Array(this.ambientCount * 3);
    const ambCol = new Float32Array(this.ambientCount * 3);
    for (let i = 0; i < this.ambientCount; i += 1) {
      const angle = (i / this.ambientCount) * Math.PI * 2;
      const radius = 0.082 + (i % 5) * 0.028;
      const baseY = 0.018 + ((i * 23) % 105) / 1000;
      this.ambientSeeds.push({ angle, radius, baseY, speed: 0.36 + (i % 4) * 0.14, phase: i * 0.7 });
      ambPos[i * 3] = Math.cos(angle) * radius;
      ambPos[i * 3 + 1] = baseY;
      ambPos[i * 3 + 2] = Math.sin(angle) * radius;

      const c = PASTEL_SPARKLE_COLORS[i % PASTEL_SPARKLE_COLORS.length];
      ambCol[i * 3] = c.r;
      ambCol[i * 3 + 1] = c.g;
      ambCol[i * 3 + 2] = c.b;
    }
    this.ambGeo = new THREE.BufferGeometry();
    this.ambGeo.setAttribute("position", new THREE.BufferAttribute(ambPos, 3));
    this.ambGeo.setAttribute("color", new THREE.BufferAttribute(ambCol, 3));
    this.ambMat = new THREE.PointsMaterial({
      size: 0.018,
      map: this.starTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.90,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    this.ambPoints = new THREE.Points(this.ambGeo, this.ambMat);
    this.ambPoints.name = "destellos_ambientales";
    scene.add(this.ambPoints);

    this.burstMax = 110;
    this.burstCursor = 0;
    this.burstState = Array.from({ length: this.burstMax }, () => ({
      life: 0,
      maxLife: 1,
      vx: 0,
      vy: 0,
      vz: 0,
    }));
    const bPos = new Float32Array(this.burstMax * 3);
    const bCol = new Float32Array(this.burstMax * 3);
    for (let i = 0; i < this.burstMax; i += 1) {
      bPos[i * 3 + 1] = -10;
    }
    this.burstGeo = new THREE.BufferGeometry();
    this.burstGeo.setAttribute("position", new THREE.BufferAttribute(bPos, 3));
    this.burstGeo.setAttribute("color", new THREE.BufferAttribute(bCol, 3));
    this.burstMat = new THREE.PointsMaterial({
      size: 0.026,
      map: this.starTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.96,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    this.burstPoints = new THREE.Points(this.burstGeo, this.burstMat);
    this.burstPoints.name = "destellos_comando";
    scene.add(this.burstPoints);

    this.haloRing = new THREE.Mesh(
      new THREE.RingGeometry(0.052, 0.059, 48),
      new THREE.MeshBasicMaterial({
        color: 0xf472b6,
        transparent: true,
        opacity: 0.44,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.haloRing.rotation.x = -Math.PI / 2;
    this.haloRing.position.y = 0.0009;
    this.haloRing.name = "aro_destello_suelo";
    scene.add(this.haloRing);

    this._clock = 0;
    this._pulse = 0;
    this._trailTimer = 0;
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    this.ambPoints.visible = this.enabled;
    this.burstPoints.visible = this.enabled;
    this.haloRing.visible = this.enabled;
  }

  emitBurst(origin, { count = 20, colorHex = null, spread = 0.024, speed = 0.08 } = {}) {
    if (!this.enabled) return;
    const posArr = this.burstGeo.attributes.position.array;
    const colArr = this.burstGeo.attributes.color.array;
    const overrideColor = colorHex ? new THREE.Color(colorHex) : null;

    for (let k = 0; k < count; k += 1) {
      const idx = this.burstCursor;
      this.burstCursor = (this.burstCursor + 1) % this.burstMax;
      const st = this.burstState[idx];

      const ang = Math.random() * Math.PI * 2;
      const elev = 0.28 + Math.random() * 0.95;
      const spd = speed * (0.45 + Math.random() * 0.85);

      posArr[idx * 3] = origin.x + (Math.random() - 0.5) * spread;
      posArr[idx * 3 + 1] = Math.max(0.005, origin.y + (Math.random() - 0.5) * spread);
      posArr[idx * 3 + 2] = origin.z + (Math.random() - 0.5) * spread;

      st.vx = Math.cos(ang) * spd;
      st.vy = elev * spd * 1.15;
      st.vz = Math.sin(ang) * spd;
      st.maxLife = 0.60 + Math.random() * 0.45;
      st.life = st.maxLife;

      const c = overrideColor || PASTEL_SPARKLE_COLORS[idx % PASTEL_SPARKLE_COLORS.length];
      colArr[idx * 3] = c.r;
      colArr[idx * 3 + 1] = c.g;
      colArr[idx * 3 + 2] = c.b;
    }

    this._pulse = 1.0;
    this.burstGeo.attributes.position.needsUpdate = true;
    this.burstGeo.attributes.color.needsUpdate = true;
  }

  update(dt, pose) {
    if (!this.enabled) return;
    this._clock += dt;
    this._pulse = Math.max(0, this._pulse - dt * 1.8);

    const cx = pose?.x || 0;
    const cz = pose?.z || 0;
    const isMoving = pose && pose.activeCommand && pose.activeCommand !== "DETENER";

    const scale = 1 + Math.sin(this._clock * 3.0) * 0.03 + this._pulse * 0.14;
    this.haloRing.position.set(cx, 0.0009, cz);
    this.haloRing.scale.set(scale, scale, 1);
    this.haloRing.material.opacity = isMoving ? 0.68 : 0.30 + this._pulse * 0.35;
    this.haloRing.material.color.setHex(
      isMoving ? 0xec4899 : (pose?.ledOn ? 0xc084fc : 0x94a3b8)
    );

    const ambArr = this.ambGeo.attributes.position.array;
    for (let i = 0; i < this.ambientCount; i += 1) {
      const s = this.ambientSeeds[i];
      const ang = s.angle + this._clock * s.speed * 0.35;
      ambArr[i * 3] = cx + Math.cos(ang) * s.radius;
      ambArr[i * 3 + 1] = s.baseY + Math.sin(this._clock * 2.2 + s.phase) * 0.012;
      ambArr[i * 3 + 2] = cz + Math.sin(ang) * s.radius;
    }
    this.ambGeo.attributes.position.needsUpdate = true;
    this.ambMat.opacity = 0.64 + Math.sin(this._clock * 3.6) * 0.24;

    if (isMoving) {
      this._trailTimer += dt;
      if (this._trailTimer >= 0.085) {
        this._trailTimer = 0;
        const cmd = pose.activeCommand;
        if (cmd === "SUBIR_BRAZO" || cmd === "BAJAR_BRAZO") {
          const tip = pose.fk?.pivots?.teeth || { x: cx + 0.06, y: 0.05, z: cz };
          this.emitBurst(tip, { count: 5, colorHex: 0xec4899, spread: 0.018, speed: 0.05 });
        } else if (cmd === "GIRAR_IZQUIERDA" || cmd === "GIRAR_DERECHA") {
          this.emitBurst({ x: cx, y: 0.036, z: cz }, { count: 5, colorHex: 0xa855f7, spread: 0.044, speed: 0.045 });
        } else {
          this.emitBurst({ x: cx, y: 0.012, z: cz }, { count: 5, colorHex: 0x0ea5e9, spread: 0.052, speed: 0.045 });
        }
      }
    }

    const bArr = this.burstGeo.attributes.position.array;
    let dirty = false;
    for (let i = 0; i < this.burstMax; i += 1) {
      const st = this.burstState[i];
      if (st.life <= 0) continue;
      st.life -= dt;
      dirty = true;
      if (st.life <= 0) {
        bArr[i * 3 + 1] = -10;
      } else {
        bArr[i * 3] += st.vx * dt;
        bArr[i * 3 + 1] += st.vy * dt;
        bArr[i * 3 + 2] += st.vz * dt;
        st.vy -= 0.04 * dt;
      }
    }
    if (dirty) {
      this.burstGeo.attributes.position.needsUpdate = true;
    }
  }

  dispose() {
    this.starTex.dispose();
    this.ambGeo.dispose();
    this.ambMat.dispose();
    this.burstGeo.dispose();
    this.burstMat.dispose();
    this.haloRing.geometry.dispose();
    this.haloRing.material.dispose();
  }
}

export class ExcavatorTwinViewer {
  constructor({ container, kinematics = null, onTelemetry = () => {}, onError = () => {} }) {
    this.container = container;
    this.kinematics = kinematics || new ExcavatorKinematics();
    this.onTelemetry = onTelemetry;
    this.onError = onError;

    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.controls = null;
    this.model = null;
    this.customGlbRoot = null;
    this.sparkles = null;
    this.actionFx = null;
    this.axesHelper = null;
    this.skyDome = null;
    this.envRT = null;
    this.floorMesh = null;
    this.floorTexture = null;

    // Estela de recorrido en el suelo (para ver claramente desde dónde te moviste)
    this._trailMaxPoints = 200;
    this._trailPoints = [];
    this._trailLine = null;
    this._trailGeo = null;

    this._rafId = null;
    this._running = false;
    this._lastTs = 0;
    this._fpsFrames = 0;
    this._fpsAcc = 0;
    this._currentFps = 0;
    this._telemetryTimer = 0;
    this._resizeObserver = null;
    this._followChassis = true;
    this._lastChassisPos = new THREE.Vector3();
    this._activePreset = "iso";
  }

  init() {
    if (!this.container) {
      throw new Error("Contenedor 3D no encontrado.");
    }

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: "high-performance",
        preserveDrawingBuffer: true,
      });
    } catch (err) {
      const msg = `WebGL no disponible en este dispositivo: ${err?.message || err}`;
      this.onError(msg);
      throw new Error(msg);
    }

    this.renderer = renderer;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.16;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xfcf4ff);
    this.scene.fog = new THREE.Fog(0xfcf4ff, 0.90, 2.3);

    // Cielo degradado pastel suave (ligero y ultra fluido en móvil y escritorio)
    this.skyDome = createPastelSkyDome();
    this.scene.add(this.skyDome.mesh);

    const w = Math.max(240, this.container.clientWidth || 540);
    const h = Math.max(180, this.container.clientHeight || 300);
    this.camera = new THREE.PerspectiveCamera(36, w / h, 0.005, 5.0);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.renderer.domElement.style.display = "block";

    this.container.textContent = "";
    this.container.appendChild(this.renderer.domElement);

    // Iluminación estudio pastel cálida y brillante (4 luces rápidas para brillo metálico/satinado sin lag)
    const hemi = new THREE.HemisphereLight(0xffffff, 0xf3e8ff, 1.32);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfffbeb, 1.95);
    keyLight.position.set(0.34, 0.52, -0.30);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(512, 512);
    keyLight.shadow.camera.near = 0.05;
    keyLight.shadow.camera.far = 1.4;
    const d = 0.34;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0005;
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xe0f2fe, 0.95);
    fillLight.position.set(-0.30, 0.26, 0.34);
    this.scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xf9a8d4, 0.90);
    rimLight.position.set(-0.24, 0.18, -0.32);
    this.scene.add(rimLight);

    // Plano suelo métrico 1:1 (0.60 m × 0.60 m -> -30 cm a +30 cm exactos)
    this.floorTexture = createMetricFloorTexture();
    const floorMat = new THREE.MeshStandardMaterial({
      map: this.floorTexture,
      roughness: 0.88,
      metalness: 0.04,
      side: THREE.FrontSide,
    });
    this.floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.60, 0.60), floorMat);
    this.floorMesh.rotation.x = -Math.PI / 2;
    this.floorMesh.position.y = 0;
    this.floorMesh.receiveShadow = true;
    this.floorMesh.name = "suelo_coordenadas_metrico";
    this.scene.add(this.floorMesh);

    // Ejes 3D +X / +Y / +Z con etiquetas flotantes
    this.axesHelper = createCoordinateAxes3D();
    this.scene.add(this.axesHelper.group);

    // Estela luminosa rosa del recorrido en el plano (X, Z)
    this._trailGeo = new THREE.BufferGeometry();
    this._trailLine = new THREE.Line(
      this._trailGeo,
      new THREE.LineBasicMaterial({ color: 0xec4899, transparent: true, opacity: 0.82 })
    );
    this._trailLine.name = "estela_recorrido";
    this.scene.add(this._trailLine);
    this.clearTrail();

    // Modelo exacto de la Excavadora 1:64 "970 TRUCK"
    this.model = buildExcavator970Model();
    this.scene.add(this.model.root);

    // Destellos mágicos pastel ✨ + Indicadores 3D de acción en vivo
    this.sparkles = new PastelSparkleSystem(this.scene);
    this.actionFx = new ActionFeedback3D(this.scene);

    // OrbitControls
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.09;
    this.controls.maxDistance = 0.85;
    this.controls.maxPolarAngle = Math.PI * 0.98;

    this.applyPoseNow();
    this.setCameraPreset("iso");

    if (typeof ResizeObserver !== "undefined") {
      this._resizeObserver = new ResizeObserver(() => this.resize());
      this._resizeObserver.observe(this.container);
    } else {
      window.addEventListener("resize", this._boundResize = () => this.resize());
    }

    this.start();
    return this;
  }

  clearTrail() {
    this._trailPoints = [new THREE.Vector3(0, 0.002, 0)];
    if (this._trailGeo) {
      this._trailGeo.setFromPoints(this._trailPoints);
    }
  }

  _appendTrailPoint(x, z) {
    const last = this._trailPoints[this._trailPoints.length - 1];
    if (!last || Math.hypot(x - last.x, z - last.z) >= 0.004) {
      this._trailPoints.push(new THREE.Vector3(x, 0.002, z));
      if (this._trailPoints.length > this._trailMaxPoints) {
        this._trailPoints.shift();
      }
      this._trailGeo?.setFromPoints(this._trailPoints);
    }
  }

  triggerCommandSparkles(codigo) {
    if (!this.sparkles) return;
    const pose = this.kinematics.getPose();
    const cmd = String(codigo || "").toUpperCase();
    const cx = pose.x || 0;
    const cz = pose.z || 0;

    if (cmd === "SUBIR_BRAZO" || cmd === "BAJAR_BRAZO") {
      const tip = pose.fk?.pivots?.teeth || { x: cx + 0.06, y: 0.045, z: cz };
      this.sparkles.emitBurst(tip, { count: 24, colorHex: 0xec4899, spread: 0.024, speed: 0.085 });
    } else if (cmd === "GIRAR_IZQUIERDA" || cmd === "GIRAR_DERECHA") {
      this.sparkles.emitBurst({ x: cx, y: 0.045, z: cz }, { count: 22, colorHex: 0xa855f7, spread: 0.045, speed: 0.078 });
    } else if (cmd === "LUZ_LED") {
      this.sparkles.emitBurst({ x: cx, y: 0.062, z: cz }, { count: 28, colorHex: 0xf59e0b, spread: 0.022, speed: 0.085 });
    } else if (cmd === "DETENER") {
      this.sparkles.emitBurst({ x: cx, y: 0.030, z: cz }, { count: 14, colorHex: 0xf43f5e, spread: 0.048, speed: 0.06 });
    } else {
      this.sparkles.emitBurst({ x: cx, y: 0.018, z: cz }, { count: 20, colorHex: 0x0ea5e9, spread: 0.055, speed: 0.075 });
    }
  }

  setSparklesEnabled(enabled) {
    this.sparkles?.setEnabled(enabled);
  }

  setAxesVisible(visible) {
    if (this.axesHelper) this.axesHelper.group.visible = Boolean(visible);
    if (this._trailLine) this._trailLine.visible = Boolean(visible);
    this.renderer?.render(this.scene, this.camera);
  }

  start() {
    if (this._running) return;
    this._running = true;
    this._lastTs = performance.now();
    const tick = (now) => {
      if (!this._running) return;
      this._rafId = window.requestAnimationFrame(tick);

      const rawDt = (now - this._lastTs) / 1000;
      this._lastTs = now;
      const dt = Math.min(Math.max(rawDt, 0), KINEMATIC_SPEEDS.MAX_DT_SEC);

      const pose = this.kinematics.step(dt);
      this.model.applyPose(pose);
      this.sparkles?.update(dt, pose);
      this.actionFx?.update(dt, pose);

      if (Math.abs(pose.x - this._lastChassisPos.x) > 1e-6 || Math.abs(pose.z - this._lastChassisPos.z) > 1e-6) {
        this._appendTrailPoint(pose.x, pose.z);
        if (this._followChassis && this.controls) {
          const dx = pose.x - this._lastChassisPos.x;
          const dz = pose.z - this._lastChassisPos.z;
          this.camera.position.x += dx;
          this.camera.position.z += dz;
          this.controls.target.x += dx;
          this.controls.target.z += dz;
        }
        this._lastChassisPos.set(pose.x, 0, pose.z);
      }

      this.controls?.update();
      this.renderer.render(this.scene, this.camera);

      this._fpsFrames += 1;
      this._fpsAcc += rawDt;
      this._telemetryTimer += rawDt;
      if (this._fpsAcc >= 0.5) {
        this._currentFps = Math.round(this._fpsFrames / this._fpsAcc);
        this._fpsFrames = 0;
        this._fpsAcc = 0;
      }
      if (this._telemetryTimer >= 0.12) {
        this._telemetryTimer = 0;
        this.onTelemetry({ fps: this._currentFps, pose, preset: this._activePreset });
      }
    };
    this._rafId = window.requestAnimationFrame(tick);
  }

  stop() {
    this._running = false;
    if (this._rafId !== null) {
      window.cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }

  applyPoseNow() {
    if (!this.model) return;
    const pose = this.kinematics.getPose();
    this.model.applyPose(pose);
    this.actionFx?.update(0.016, pose);
    this._lastChassisPos.set(pose.x, 0, pose.z);
    if (this.renderer && this.scene && this.camera) {
      this.renderer.render(this.scene, this.camera);
    }
  }

  setCameraPreset(presetKey) {
    const preset = CAMERA_PRESETS[presetKey] || CAMERA_PRESETS.iso;
    this._activePreset = presetKey in CAMERA_PRESETS ? presetKey : "iso";
    const pose = this.kinematics.getPose();

    const showFloor = this._activePreset !== "bottom";
    if (this.floorMesh) this.floorMesh.visible = showFloor;
    if (this.sparkles?.haloRing) {
      this.sparkles.haloRing.visible = this.sparkles.enabled && showFloor;
    }

    this.camera.position.set(
      pose.x + preset.pos[0],
      preset.pos[1],
      pose.z + preset.pos[2]
    );
    if (this.controls) {
      this.controls.target.set(
        pose.x + preset.target[0],
        preset.target[1],
        pose.z + preset.target[2]
      );
      this.controls.update();
    } else {
      this.camera.lookAt(pose.x + preset.target[0], preset.target[1], pose.z + preset.target[2]);
    }
    this.renderer?.render(this.scene, this.camera);
  }

  zoomBy(factor = 0.85) {
    if (!this.camera || !this.controls) return;
    const offset = this.camera.position.clone().sub(this.controls.target);
    const nextLen = Math.max(this.controls.minDistance, Math.min(this.controls.maxDistance, offset.length() * factor));
    offset.setLength(nextLen);
    this.camera.position.copy(this.controls.target).add(offset);
    this.controls.update();
  }

  setPivotHelpersVisible(visible) {
    this.model?.setPivotHelpersVisible(visible);
    this.renderer?.render(this.scene, this.camera);
  }

  captureDataUrl() {
    if (!this.renderer || !this.scene || !this.camera) return "";
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL("image/png");
  }

  loadCustomGlb(file) {
    return new Promise((resolve, reject) => {
      if (!file) {
        reject(new Error("Selecciona un archivo .glb o .gltf válido."));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("No se pudo leer el archivo .glb."));
      reader.onload = () => {
        const loader = new GLTFLoader();
        loader.parse(
          reader.result,
          "",
          (gltf) => {
            this.clearCustomGlb();
            const group = gltf.scene;
            const box = new THREE.Box3().setFromObject(group);
            const size = box.getSize(new THREE.Vector3());
            const maxDim = Math.max(size.x, size.y, size.z, 1e-4);
            if (maxDim > 0.35 || maxDim < 0.04) {
              const scale = 0.148 / maxDim;
              group.scale.setScalar(scale);
            }
            const box2 = new THREE.Box3().setFromObject(group);
            group.position.y -= box2.min.y;
            group.traverse((obj) => {
              if (obj.isMesh) {
                obj.castShadow = true;
                obj.receiveShadow = true;
              }
            });
            this.customGlbRoot = group;
            if (this.model?.root) this.model.root.visible = false;
            this.scene.add(group);
            this.renderer?.render(this.scene, this.camera);
            resolve({ name: file.name, sizeBytes: file.size });
          },
          (err) => reject(new Error(`Error parseando glTF/GLB: ${err?.message || err}`))
        );
      };
      reader.readAsArrayBuffer(file);
    });
  }

  clearCustomGlb() {
    if (this.customGlbRoot) {
      this.scene?.remove(this.customGlbRoot);
      this.customGlbRoot = null;
    }
    if (this.model?.root) {
      this.model.root.visible = true;
      this.applyPoseNow();
    }
  }

  exportGlb(filename = "excavadora_970_truck_1_64.glb") {
    return new Promise((resolve, reject) => {
      if (!this.model?.root) {
        reject(new Error("Modelo 3D no inicializado."));
        return;
      }
      const exporter = new GLTFExporter();
      exporter.parse(
        this.model.root,
        (result) => {
          const blob = new Blob([result], { type: "model/gltf-binary" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = filename;
          document.body.appendChild(a);
          a.click();
          a.remove();
          window.setTimeout(() => URL.revokeObjectURL(url), 1500);
          resolve({ sizeBytes: blob.size, filename });
        },
        (err) => reject(err),
        { binary: true }
      );
    });
  }

  resize() {
    if (!this.container || !this.renderer || !this.camera) return;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w < 10 || h < 10) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.renderer.render(this.scene, this.camera);
  }

  async toggleFullscreen(targetEl = null) {
    const el = targetEl || this.container;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (el.requestFullscreen) {
        await el.requestFullscreen();
      }
    } catch {
      // ignorar
    }
  }

  dispose() {
    this.stop();
    this._resizeObserver?.disconnect();
    if (this._boundResize) window.removeEventListener("resize", this._boundResize);
    this.controls?.dispose();
    this.sparkles?.dispose();
    this.actionFx?.dispose();
    this.axesHelper?.dispose();
    this.skyDome?.tex.dispose();
    this.skyDome?.geo.dispose();
    this.skyDome?.mat.dispose();
    this.envRT?.dispose();
    this._trailGeo?.dispose();
    this._trailLine?.material?.dispose();
    this.model?.dispose();
    this.floorTexture?.dispose();
    this.floorMesh?.geometry?.dispose();
    this.floorMesh?.material?.dispose();
    this.renderer?.dispose();
  }
}
