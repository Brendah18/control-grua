/**
 * @file excavator-textures.js
 * Generador procedural de texturas Canvas 2D PBR fieles a la Excavadora RC 1:64 "970 TOP / TRUCK".
 * Evita dependencias externas y reproduce exactamente las franjas grises, el rótulo "970 TOP",
 * el triángulo de precaución, las rejillas traseras y la calcomanía roja/negra "TRUCK" del brazo.
 */

import * as THREE from "three";

/**
 * Panel lateral amarillo-ámbar con 2 franjas grises, rótulo "970 TOP",
 * triángulo de precaución y rejillas de ventilación traseras (idéntico a las fotos reales).
 */
export function createBody970SideTexture({ rightSide = false } = {}) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");

  // Fondo amarillo-ámbar industrial del cuerpo 970
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, "#f2a92c");
  grad.addColorStop(0.55, "#e6961d");
  grad.addColorStop(1, "#cc7e12");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);

  // Borde inferior gris grafito
  ctx.fillStyle = "#3f444c";
  ctx.fillRect(0, 224, 512, 32);

  // Dos líneas grises horizontales características (como en foto 2 y 3)
  ctx.fillStyle = "#484e57";
  ctx.fillRect(28, 42, 456, 12);
  ctx.fillRect(28, 196, 456, 10);

  // Líneas verticales de panelado del motor
  ctx.strokeStyle = "rgba(55, 42, 20, 0.42)";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(rightSide ? 112 : 255, 54);
  ctx.lineTo(rightSide ? 112 : 255, 196);
  ctx.moveTo(rightSide ? 280 : 405, 54);
  ctx.lineTo(rightSide ? 280 : 405, 196);
  ctx.stroke();

  // Rótulo "970 TOP" despejado de la cabina blanca en el lado izquierdo y simétrico en el derecho
  const textX = rightSide ? 298 : 98;
  ctx.fillStyle = "#18191c";
  ctx.font = "900 66px 'Arial Black', Impact, sans-serif";
  ctx.textBaseline = "middle";
  ctx.fillText("970", textX, 120);

  ctx.font = "800 22px Arial, sans-serif";
  ctx.fillStyle = "#2b2d31";
  ctx.fillText("TOP", textX + 86, 166);

  // Triángulo de advertencia amarillo/negro
  ctx.save();
  ctx.translate(rightSide ? 236 : 302, 134);
  ctx.strokeStyle = "#1e2024";
  ctx.fillStyle = "#facc15";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(0, -18);
  ctx.lineTo(18, 14);
  ctx.lineTo(-18, 14);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#1e2024";
  ctx.font = "900 18px Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("!", 0, 4);
  ctx.restore();

  // Rejillas de ventilación traseras oscuras (4 ranuras hacia la parte trasera -X)
  const ventX = rightSide ? 38 : 422;
  ctx.fillStyle = "#252930";
  for (let i = 0; i < 4; i += 1) {
    const y = 78 + i * 26;
    ctx.beginPath();
    ctx.roundRect(ventX, y, 52, 13, 6);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Calcomanía exacta "TRUCK" (negro + rojo + flama) en los costados del brazo principal.
 */
export function createBoomTruckDecalTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");

  ctx.clearRect(0, 0, 512, 128);

  // Fondo semitransparente igual al brazo para fundirse sin bordes duros
  ctx.fillStyle = "rgba(232, 152, 30, 0.01)";
  ctx.fillRect(0, 0, 512, 128);

  // Pequeño texto superior "SUPER POWER"
  ctx.fillStyle = "#7c1d1d";
  ctx.font = "800 18px Arial, sans-serif";
  ctx.fillText("SUPER POWER", 156, 30);

  // "T" roja sobresaliente
  ctx.fillStyle = "#dc2626";
  ctx.font = "900 74px 'Arial Black', Impact, sans-serif";
  ctx.textBaseline = "middle";
  ctx.fillText("T", 78, 76);

  // "RUCK" en negro sólido con perfil rojo
  ctx.fillStyle = "#16171a";
  ctx.font = "900 62px 'Arial Black', Impact, sans-serif";
  ctx.fillText("RUCK", 132, 78);

  // Detalle rojo estilizado al final (como la flama de la calcomanía)
  ctx.fillStyle = "#dc2626";
  ctx.beginPath();
  ctx.moveTo(358, 52);
  ctx.quadraticCurveTo(400, 48, 424, 72);
  ctx.quadraticCurveTo(392, 76, 376, 98);
  ctx.quadraticCurveTo(372, 78, 358, 86);
  ctx.closePath();
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Textura de goma dentada para las orugas (soporta desplazamiento UV si se requiere).
 */
export function createTrackRubberTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#1b1e23";
  ctx.fillRect(0, 0, 128, 256);

  for (let y = 0; y < 256; y += 32) {
    ctx.fillStyle = "#2b3038";
    ctx.fillRect(8, y + 4, 112, 12);
    ctx.fillStyle = "#111317";
    ctx.fillRect(8, y + 18, 112, 6);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Cuadrícula métrica limpia del suelo (cada cuadro = 50 mm = 5 cm en escala real 1:64).
 */
export function createMetricFloorTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#f9f5ff";
  ctx.fillRect(0, 0, 512, 512);

  // Subcuadrícula suave (cada 10 mm)
  ctx.strokeStyle = "rgba(168, 85, 247, 0.11)";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 512; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(512, i);
    ctx.stroke();
  }

  // Línea principal cada 50 mm
  ctx.strokeStyle = "rgba(236, 72, 153, 0.28)";
  ctx.lineWidth = 2.5;
  ctx.strokeRect(1, 1, 510, 510);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 16);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
