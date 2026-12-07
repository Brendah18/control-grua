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
 * Plano de coordenadas métricas 1:1 (0.60 m × 0.60 m -> -30 cm a +30 cm en X y Z).
 * Incluye cuadrícula pastel cada 2.5 cm / 5 cm, anillos de radio, brújula (+X FRENTE, -Z IZQ, +Z DER)
 * y numeración exacta en centímetros alineada 1:1 con las coordenadas del mundo Three.js.
 */
export function createMetricFloorTexture() {
  const S = 1024;
  const HALF = S / 2;
  const RANGE_CM = 30; // ±30 cm
  const pxPerCm = S / (RANGE_CM * 2);

  const canvas = document.createElement("canvas");
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext("2d");

  // Fondo pastel luminoso radial (rosa perla al centro -> lila suave afuera)
  const bg = ctx.createRadialGradient(HALF, HALF, 30, HALF, HALF, HALF * 1.05);
  bg.addColorStop(0, "#fff9fc");
  bg.addColorStop(0.55, "#faf2ff");
  bg.addColorStop(1, "#efe4ff");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, S, S);

  // Subcuadrícula cada 2.5 cm
  ctx.strokeStyle = "rgba(168, 85, 247, 0.11)";
  ctx.lineWidth = 1;
  for (let cm = -RANGE_CM; cm <= RANGE_CM; cm += 2.5) {
    const p = HALF + cm * pxPerCm;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, S);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(S, p);
    ctx.stroke();
  }

  // Cuadrícula principal cada 5 cm
  ctx.strokeStyle = "rgba(236, 72, 153, 0.24)";
  ctx.lineWidth = 2;
  for (let cm = -RANGE_CM; cm <= RANGE_CM; cm += 5) {
    const p = HALF + cm * pxPerCm;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, S);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(S, p);
    ctx.stroke();
  }

  // Anillos concéntricos de referencia (5, 10, 15, 20 cm)
  ctx.save();
  ctx.setLineDash([7, 7]);
  ctx.strokeStyle = "rgba(147, 51, 234, 0.24)";
  ctx.lineWidth = 2;
  for (const radCm of [5, 10, 15, 20]) {
    ctx.beginPath();
    ctx.arc(HALF, HALF, radCm * pxPerCm, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  // Eje X central (rosa fuerte: -X atrás <-> +X frente)
  ctx.strokeStyle = "#ec4899";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(28, HALF);
  ctx.lineTo(S - 28, HALF);
  ctx.stroke();

  // Eje Z central (azul cielo: -Z izquierda <-> +Z derecha)
  ctx.strokeStyle = "#0ea5e9";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(HALF, 28);
  ctx.lineTo(HALF, S - 28);
  ctx.stroke();

  // Marcadores numéricos exactos cada 5 cm sobre eje X y eje Z
  ctx.font = "900 18px 'Segoe UI', Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  for (let cm = -25; cm <= 25; cm += 5) {
    if (cm === 0) continue;
    const p = HALF + cm * pxPerCm;
    const label = cm > 0 ? `+${cm}` : `${cm}`;

    // Etiqueta sobre eje X (rosa)
    ctx.fillStyle = "rgba(255, 255, 255, 0.88)";
    ctx.fillRect(p - 20, HALF + 8, 40, 22);
    ctx.fillStyle = "#be185d";
    ctx.fillText(label, p, HALF + 19);

    // Etiqueta sobre eje Z (azul cielo)
    ctx.fillStyle = "rgba(255, 255, 255, 0.88)";
    ctx.fillRect(HALF + 8, p - 11, 42, 22);
    ctx.fillStyle = "#0369a1";
    ctx.fillText(label, HALF + 29, p);
  }

  // Punto de origen (0, 0)
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.arc(HALF, HALF, 16, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#9333ea";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = "#581c87";
  ctx.font = "900 14px 'Segoe UI', Arial, sans-serif";
  ctx.fillText("0,0", HALF, HALF + 1);

  // Etiquetas de brújula grandes y claras (en bordes del plano)
  function drawPill(text, x, y, bgColor, textColor) {
    ctx.font = "900 22px 'Segoe UI', Arial, sans-serif";
    const w = ctx.measureText(text).width + 26;
    ctx.fillStyle = bgColor;
    ctx.beginPath();
    ctx.roundRect(x - w / 2, y - 18, w, 36, 18);
    ctx.fill();
    ctx.fillStyle = textColor;
    ctx.fillText(text, x, y + 1);
  }

  drawPill("+X FRENTE ▶", S - 112, HALF - 34, "rgba(236, 72, 153, 0.92)", "#ffffff");
  drawPill("◀ -X ATRÁS", 108, HALF - 34, "rgba(244, 114, 182, 0.85)", "#ffffff");
  drawPill("▲ -Z IZQUIERDA", HALF, 46, "rgba(147, 51, 234, 0.88)", "#ffffff");
  drawPill("▼ +Z DERECHA", HALF, S - 46, "rgba(14, 165, 233, 0.90)", "#ffffff");

  // Etiqueta sutil de escala
  ctx.font = "800 15px 'Segoe UI', Arial, sans-serif";
  ctx.fillStyle = "rgba(88, 28, 135, 0.55)";
  ctx.fillText("Cuadrícula métrica: 5 cm · Escala real 1:64", S - 190, S - 26);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}
