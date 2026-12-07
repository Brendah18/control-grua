/**
 * @file twin-viewer.js
 * Visor 3D PBR pastel con destellos mágicos (Three.js + OrbitControls + GLTFExporter)
 * para el Gemelo Digital 1:64 "970 TRUCK".
 *
 * CARACTERÍSTICAS:
 * - Escena PBR luminosa en paleta pastel (rosa, lila, cielo) con aro luminoso en el suelo.
 * - Destellos 3D flotantes suaves + ráfagas de estrellas pastel al accionar brazo, cabina, orugas o LED.
 * - 7 preajustes de cámara (3/4 Referencia + 6 vistas ortogonales), OrbitControls, zoom, fullscreen.
 * - Bucle requestAnimationFrame con delta acotado (<= 0.05 s) y medidor real de FPS.
 * - Exportación binaria `.glb` (glTF 2.0) de la réplica exacta mediante GLTFExporter.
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
  iso:    Object.freeze({ label: "3/4 Referencia", pos: [0.222, 0.158, -0.236], target: [0.018, 0.058, 0.0] }),
  front:  Object.freeze({ label: "Frontal",        pos: [0.305, 0.068,  0.000], target: [0.020, 0.052, 0.0] }),
  back:   Object.freeze({ label: "Trasera",        pos: [-0.255, 0.068, 0.000], target: [0.005, 0.048, 0.0] }),
  left:   Object.freeze({ label: "Lateral Izq.",   pos: [0.028, 0.054, -0.255], target: [0.028, 0.048, 0.0] }),
  right:  Object.freeze({ label: "Lateral Der.",   pos: [0.028, 0.054,  0.255], target: [0.028, 0.048, 0.0] }),
  top:    Object.freeze({ label: "Superior",       pos: [0.028, 0.285, -0.001], target: [0.028, 0.020, 0.0] }),
  bottom: Object.freeze({ label: "Inferior",       pos: [0.022, -0.185, -0.020], target: [0.018, 0.018, 0.0] }),
});

const PASTEL_SPARKLE_COLORS = [
  new THREE.Color(0xec4899), // rosa brillante pastel
  new THREE.Color(0xa855f7), // lila mágico
  new THREE.Color(0x38bdf8), // cielo luminoso
  new THREE.Color(0xf59e0b), // dorado destello
  new THREE.Color(0x10b981), // menta suave
];

/**
 * Textura de estrella de 4 puntas luminosa (Canvas 2D) pensada para lucir vibrante sobre fondo pastel.
 */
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

  // Destello de 4 puntas afiladas ✨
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

/**
 * Sistema ligero de destellos pastel (estrellas flotantes + ráfagas al ejecutar comandos).
 * Usa buffers fijos (cero asignaciones por cuadro) para mantener FPS altos en móvil y escritorio.
 */
class PastelSparkleSystem {
  constructor(scene) {
    this.scene = scene;
    this.enabled = true;
    this.starTex = createStarSparkleTexture();

    // 1. Destellos ambientales suaves flotando alrededor del escenario
    this.ambientCount = 34;
    this.ambientSeeds = [];
    const ambPos = new Float32Array(this.ambientCount * 3);
    const ambCol = new Float32Array(this.ambientCount * 3);
    for (let i = 0; i < this.ambientCount; i += 1) {
      const angle = (i / this.ambientCount) * Math.PI * 2;
      const radius = 0.085 + (i % 5) * 0.028;
      const baseY = 0.02 + ((i * 19) % 100) / 1000;
      this.ambientSeeds.push({ angle, radius, baseY, speed: 0.35 + (i % 4) * 0.14, phase: i * 0.7 });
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
      size: 0.017,
      map: this.starTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    this.ambPoints = new THREE.Points(this.ambGeo, this.ambMat);
    this.ambPoints.name = "destellos_ambientales";
    scene.add(this.ambPoints);

    // 2. Pool de ráfagas de destellos al mover comandos (96 partículas reutilizables)
    this.burstMax = 96;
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
      bPos[i * 3 + 1] = -10; // ocultas bajo el suelo cuando están inactivas
    }
    this.burstGeo = new THREE.BufferGeometry();
    this.burstGeo.setAttribute("position", new THREE.BufferAttribute(bPos, 3));
    this.burstGeo.setAttribute("color", new THREE.BufferAttribute(bCol, 3));
    this.burstMat = new THREE.PointsMaterial({
      size: 0.025,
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

    // 3. Aro pastel luminoso en el suelo alrededor del chasis
    this.haloRing = new THREE.Mesh(
      new THREE.RingGeometry(0.056, 0.064, 48),
      new THREE.MeshBasicMaterial({
        color: 0xf472b6,
        transparent: true,
        opacity: 0.42,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.haloRing.rotation.x = -Math.PI / 2;
    this.haloRing.position.y = 0.0006;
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

  emitBurst(origin, { count = 18, colorHex = null, spread = 0.025, speed = 0.075 } = {}) {
    if (!this.enabled) return;
    const posArr = this.burstGeo.attributes.position.array;
    const colArr = this.burstGeo.attributes.color.array;
    const overrideColor = colorHex ? new THREE.Color(colorHex) : null;

    for (let k = 0; k < count; k += 1) {
      const idx = this.burstCursor;
      this.burstCursor = (this.burstCursor + 1) % this.burstMax;
      const st = this.burstState[idx];

      const ang = Math.random() * Math.PI * 2;
      const elev = 0.25 + Math.random() * 0.95;
      const spd = speed * (0.45 + Math.random() * 0.85);

      posArr[idx * 3] = origin.x + (Math.random() - 0.5) * spread;
      posArr[idx * 3 + 1] = Math.max(0.004, origin.y + (Math.random() - 0.5) * spread);
      posArr[idx * 3 + 2] = origin.z + (Math.random() - 0.5) * spread;

      st.vx = Math.cos(ang) * spd;
      st.vy = elev * spd * 1.15;
      st.vz = Math.sin(ang) * spd;
      st.maxLife = 0.55 + Math.random() * 0.45;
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

    // 1. Halo pastel en el suelo siguiendo el chasis con pulso suave
    const isMoving = pose && pose.activeCommand && pose.activeCommand !== "DETENER";
    const scale = 1 + Math.sin(this._clock * 3.0) * 0.03 + this._pulse * 0.14;
    this.haloRing.position.set(cx, 0.0006, cz);
    this.haloRing.scale.set(scale, scale, 1);
    this.haloRing.material.opacity = isMoving ? 0.62 : 0.30 + this._pulse * 0.35;
    this.haloRing.material.color.setHex(
      isMoving ? 0xec4899 : (pose?.ledOn ? 0xc084fc : 0x94a3b8)
    );

    // 2. Destellos flotantes orbitales alrededor de la excavadora
    const ambArr = this.ambGeo.attributes.position.array;
    for (let i = 0; i < this.ambientCount; i += 1) {
      const s = this.ambientSeeds[i];
      const ang = s.angle + this._clock * s.speed * 0.35;
      ambArr[i * 3] = cx + Math.cos(ang) * s.radius;
      ambArr[i * 3 + 1] = s.baseY + Math.sin(this._clock * 2.2 + s.phase) * 0.012;
      ambArr[i * 3 + 2] = cz + Math.sin(ang) * s.radius;
    }
    this.ambGeo.attributes.position.needsUpdate = true;
    this.ambMat.opacity = 0.55 + Math.sin(this._clock * 3.6) * 0.22;

    // 3. Estela mágica suave mientras un movimiento está activo
    if (isMoving) {
      this._trailTimer += dt;
      if (this._trailTimer >= 0.09) {
        this._trailTimer = 0;
        const cmd = pose.activeCommand;
        if (cmd === "SUBIR_BRAZO" || cmd === "BAJAR_BRAZO") {
          const tip = pose.fk?.pivots?.teeth || { x: cx + 0.06, y: 0.05, z: cz };
          this.emitBurst(tip, { count: 4, colorHex: 0xf472b6, spread: 0.016, speed: 0.045 });
        } else if (cmd === "GIRAR_IZQUIERDA" || cmd === "GIRAR_DERECHA") {
          this.emitBurst({ x: cx, y: 0.036, z: cz }, { count: 4, colorHex: 0xc084fc, spread: 0.042, speed: 0.04 });
        } else {
          this.emitBurst({ x: cx, y: 0.012, z: cz }, { count: 4, colorHex: 0x38bdf8, spread: 0.055, speed: 0.04 });
        }
      }
    }

    // 4. Física suave de las partículas de ráfaga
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
        st.vy -= 0.04 * dt; // flotación suave tipo brillitos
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
    this.floorMesh = null;
    this.floorTexture = null;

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
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.14;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xfcf4ff);
    this.scene.fog = new THREE.Fog(0xfcf4ff, 0.72, 1.85);

    const w = Math.max(240, this.container.clientWidth || 640);
    const h = Math.max(180, this.container.clientHeight || 400);
    this.camera = new THREE.PerspectiveCamera(36, w / h, 0.005, 4.0);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.renderer.domElement.style.display = "block";

    this.container.textContent = "";
    this.container.appendChild(this.renderer.domElement);

    // Iluminación estudio pastel (luz clave cálida + relleno lila + contraluz rosa/cielo)
    const hemi = new THREE.HemisphereLight(0xfffaff, 0xf3e8ff, 1.12);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfffbeb, 1.85);
    keyLight.position.set(0.32, 0.48, -0.28);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 0.05;
    keyLight.shadow.camera.far = 1.4;
    const d = 0.42;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0004;
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xe0f2fe, 0.90);
    fillLight.position.set(-0.30, 0.24, 0.34);
    this.scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xfbcfe8, 0.72);
    rimLight.position.set(-0.22, 0.16, -0.30);
    this.scene.add(rimLight);

    // Plano suelo métrico pastel (0.96 m × 0.96 m, cada cuadro = 50 mm)
    this.floorTexture = createMetricFloorTexture();
    const floorMat = new THREE.MeshStandardMaterial({
      map: this.floorTexture,
      roughness: 0.90,
      metalness: 0.02,
      side: THREE.FrontSide,
    });
    this.floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.96, 0.96), floorMat);
    this.floorMesh.rotation.x = -Math.PI / 2;
    this.floorMesh.position.y = 0;
    this.floorMesh.receiveShadow = true;
    this.floorMesh.name = "suelo_metrico";
    this.scene.add(this.floorMesh);

    // Modelo exacto de la Excavadora 1:64 "970 TRUCK"
    this.model = buildExcavator970Model();
    this.scene.add(this.model.root);

    // Destellos mágicos pastel ✨
    this.sparkles = new PastelSparkleSystem(this.scene);

    // OrbitControls
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.085;
    this.controls.maxDistance = 0.78;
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

  /**
   * Lanza una ráfaga visual de destellos pastel en la zona correspondiente al comando ejecutado.
   */
  triggerCommandSparkles(codigo) {
    if (!this.sparkles) return;
    const pose = this.kinematics.getPose();
    const cmd = String(codigo || "").toUpperCase();
    const cx = pose.x || 0;
    const cz = pose.z || 0;

    if (cmd === "SUBIR_BRAZO" || cmd === "BAJAR_BRAZO") {
      const tip = pose.fk?.pivots?.teeth || { x: cx + 0.06, y: 0.045, z: cz };
      this.sparkles.emitBurst(tip, { count: 22, colorHex: 0xf472b6, spread: 0.024, speed: 0.085 });
    } else if (cmd === "GIRAR_IZQUIERDA" || cmd === "GIRAR_DERECHA") {
      this.sparkles.emitBurst({ x: cx, y: 0.045, z: cz }, { count: 20, colorHex: 0xc084fc, spread: 0.045, speed: 0.075 });
    } else if (cmd === "LUZ_LED") {
      this.sparkles.emitBurst({ x: cx, y: 0.062, z: cz }, { count: 26, colorHex: 0xfde047, spread: 0.022, speed: 0.08 });
    } else if (cmd === "DETENER") {
      this.sparkles.emitBurst({ x: cx, y: 0.030, z: cz }, { count: 14, colorHex: 0xfb7185, spread: 0.048, speed: 0.06 });
    } else {
      this.sparkles.emitBurst({ x: cx, y: 0.018, z: cz }, { count: 18, colorHex: 0x38bdf8, spread: 0.055, speed: 0.075 });
    }
  }

  setSparklesEnabled(enabled) {
    this.sparkles?.setEnabled(enabled);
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

      if (this._followChassis && this.controls) {
        const dx = pose.x - this._lastChassisPos.x;
        const dz = pose.z - this._lastChassisPos.z;
        if (Math.abs(dx) > 1e-6 || Math.abs(dz) > 1e-6) {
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
    this._lastChassisPos.set(pose.x, 0, pose.z);
    if (this.renderer && this.scene && this.camera) {
      this.renderer.render(this.scene, this.camera);
    }
  }

  setCameraPreset(presetKey) {
    const preset = CAMERA_PRESETS[presetKey] || CAMERA_PRESETS.iso;
    this._activePreset = presetKey in CAMERA_PRESETS ? presetKey : "iso";
    const pose = this.kinematics.getPose();

    if (this.floorMesh) {
      this.floorMesh.visible = this._activePreset !== "bottom";
    }
    if (this.sparkles?.haloRing) {
      this.sparkles.haloRing.visible = this.sparkles.enabled && this._activePreset !== "bottom";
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

  /**
   * Carga un archivo `.glb`/`.gltf` externo usando GLTFLoader y lo alinea a escala 1:64 sobre Y=0.
   */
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
            // Normalizar a escala 1:64 (~150 mm) solo si el GLB externo viene en otra escala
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
      // ignorar si el navegador bloquea fullscreen
    }
  }

  dispose() {
    this.stop();
    this._resizeObserver?.disconnect();
    if (this._boundResize) window.removeEventListener("resize", this._boundResize);
    this.controls?.dispose();
    this.sparkles?.dispose();
    this.model?.dispose();
    this.floorTexture?.dispose();
    this.floorMesh?.geometry?.dispose();
    this.floorMesh?.material?.dispose();
    this.renderer?.dispose();
  }
}
