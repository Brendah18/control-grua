/**
 * @file excavator-model-970.js
 * Réplica 3D PBR fiel de la Excavadora RC 1:64 "970 TOP / TRUCK" (11 canales, 2.4 GHz)
 * construida en Three.js con escala métrica real (1 u = 1 m), nombres de nodos estables,
 * jerarquía padre-hijo exacta, 24 zapatas animables por oruga, pistones hidráulicos
 * dinámicos entre pasadores reales y baliza LED de cabina sincronizada con 09 · LUZ_LED.
 *
 * JERARQUÍA DEL GRAFO:
 *   raiz_excavadora
 *    └─ chasis_base (x, z, yawChasis)
 *        ├─ oruga_izq (24 zapatas + rueda motriz + 4 ranuras)
 *        ├─ oruga_der (24 zapatas + rueda motriz + 4 ranuras)
 *        ├─ anillo_giro
 *        └─ plataforma_giratoria (yawPlataforma 360°)
 *            ├─ cabina (+ jaula_cabina 5 barras + luz_led_techo)
 *            ├─ cubierta_motor (+ barandales grises)
 *            ├─ pivote_brazo_principal -> brazo_principal (cuello de cisne + calcomanía TRUCK)
 *            │   └─ pivote_brazo_secundario -> brazo_secundario
 *            │       ├─ eslabon_h
 *            │       └─ pivote_cucharon -> cucharon (metálico 5 dientes)
 *            ├─ piston_brazo_izq (anclaje plataforma ↔ brazo principal)
 *            ├─ piston_brazo_der (anclaje plataforma ↔ brazo principal)
 *            ├─ piston_secundario (anclaje brazo principal ↔ cuerno brazo secundario)
 *            └─ piston_cucharon (anclaje espalda brazo secundario ↔ eslabon_h)
 */

import * as THREE from "three";
import { DIMS_MM, MM, NODE_NAMES } from "./twin-specs.js";
import {
  createBody970SideTexture,
  createBoomTruckDecalTexture,
  createTrackRubberTexture,
} from "./excavator-textures.js";

const UP_Y = new THREE.Vector3(0, 1, 0);

function enableShadows(obj, cast = true, receive = true) {
  obj.traverse((child) => {
    if (child.isMesh) {
      child.castShadow = cast;
      child.receiveShadow = receive;
    }
  });
}

/**
 * Crea un pivote visual (anillo + pequeño eje) para inspección de Fase 1.
 */
function createPivotMarker(color = 0xec4899) {
  const g = new THREE.Group();
  g.visible = false;
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(4.2 * MM, 0.55 * MM, 10, 24),
    new THREE.MeshBasicMaterial({ color, depthTest: false })
  );
  ring.renderOrder = 10;
  const axis = new THREE.Mesh(
    new THREE.CylinderGeometry(0.45 * MM, 0.45 * MM, 22 * MM, 8),
    new THREE.MeshBasicMaterial({ color, depthTest: false })
  );
  axis.rotation.x = Math.PI / 2;
  axis.renderOrder = 10;
  g.add(ring, axis);
  return g;
}

/**
 * Construye un pistón hidráulico de 2 piezas (cilindro oscuro + vástago cromado)
 * que se alinea cada cuadro entre dos anclajes reales sin despegarse ni escalarse mal.
 */
function createHydraulicPiston(name, { barrelLenMm, rodLenMm, barrelRadiusMm, rodRadiusMm }, mats) {
  const root = new THREE.Group();
  root.name = name;

  const barrelPivot = new THREE.Group();
  const barrelMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(barrelRadiusMm * MM, barrelRadiusMm * MM, barrelLenMm * MM, 14),
    mats.darkGray
  );
  barrelMesh.position.y = (barrelLenMm * 0.5) * MM;
  const collar = new THREE.Mesh(
    new THREE.CylinderGeometry((barrelRadiusMm + 0.35) * MM, (barrelRadiusMm + 0.35) * MM, 2.2 * MM, 14),
    mats.charcoal
  );
  collar.position.y = barrelLenMm * MM;
  const baseEye = new THREE.Mesh(
    new THREE.CylinderGeometry((barrelRadiusMm + 0.4) * MM, (barrelRadiusMm + 0.4) * MM, (barrelRadiusMm * 2.2) * MM, 12),
    mats.darkGray
  );
  baseEye.rotation.x = Math.PI / 2;
  barrelPivot.add(barrelMesh, collar, baseEye);

  const rodPivot = new THREE.Group();
  const rodMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(rodRadiusMm * MM, rodRadiusMm * MM, rodLenMm * MM, 12),
    mats.chrome
  );
  rodMesh.position.y = (rodLenMm * 0.5) * MM;
  const tipEye = new THREE.Mesh(
    new THREE.CylinderGeometry((barrelRadiusMm + 0.2) * MM, (barrelRadiusMm + 0.2) * MM, (barrelRadiusMm * 2.0) * MM, 12),
    mats.darkGray
  );
  tipEye.rotation.x = Math.PI / 2;
  rodPivot.add(rodMesh, tipEye);

  root.add(barrelPivot, rodPivot);
  enableShadows(root, true, true);

  return { root, barrelPivot, rodPivot };
}

/**
 * Evalúa posición (x, y) y rotación Z de una zapata a lo largo del lazo cerrado de oruga.
 */
function sampleTrackLoop(phaseM) {
  const cx = DIMS_MM.WHEEL_CENTER_X * MM;
  const cy = DIMS_MM.WHEEL_CENTER_Y * MM;
  const r = DIMS_MM.WHEEL_RADIUS * MM;
  const straight = cx * 2;
  const arc = Math.PI * r;
  const perim = 2 * straight + 2 * arc;

  let s = ((phaseM % perim) + perim) % perim;

  if (s < straight) {
    // Tramo superior (+X hacia adelante)
    return { x: -cx + s, y: cy + r, rotZ: 0 };
  }
  s -= straight;

  if (s < arc) {
    // Semicírculo delantero (baja por el frente)
    const ang = Math.PI * 0.5 - s / r;
    return {
      x: cx + r * Math.cos(ang),
      y: cy + r * Math.sin(ang),
      rotZ: ang - Math.PI * 0.5,
    };
  }
  s -= arc;

  if (s < straight) {
    // Tramo inferior sobre el suelo (-X relativo al chasis)
    return { x: cx - s, y: cy - r, rotZ: Math.PI };
  }
  s -= straight;

  // Semicírculo trasero (sube por atrás)
  const ang = -Math.PI * 0.5 - s / r;
  return {
    x: -cx + r * Math.cos(ang),
    y: cy + r * Math.sin(ang),
    rotZ: ang - Math.PI * 0.5,
  };
}

/**
 * Construye una oruga completa fiel a la 970 TRUCK:
 * bastidor gris oscuro con 4 ranuras rectangulares, rueda motriz trasera circular con tornillo,
 * tambor interior de goma y 24 zapatas dentadas animadas en bucle cerrado.
 */
function buildTrackAssembly(name, zSideSign, mats) {
  const group = new THREE.Group();
  group.name = name;

  const cx = DIMS_MM.WHEEL_CENTER_X * MM;
  const cy = DIMS_MM.WHEEL_CENTER_Y * MM;
  const r = DIMS_MM.WHEEL_RADIUS * MM;
  const beltW = DIMS_MM.TRACK_BELT_WIDTH * MM;
  const frameW = 8.4 * MM;

  // 1. Núcleo interior de la banda de goma (estadio extruido)
  const innerR = r - 0.7 * MM;
  const beltShape = new THREE.Shape();
  beltShape.absarc(cx, cy, innerR, -Math.PI * 0.5, Math.PI * 0.5, false);
  beltShape.absarc(-cx, cy, innerR, Math.PI * 0.5, Math.PI * 1.5, false);
  beltShape.closePath();

  const beltGeo = new THREE.ExtrudeGeometry(beltShape, {
    depth: beltW,
    bevelEnabled: true,
    bevelThickness: 0.45 * MM,
    bevelSize: 0.35 * MM,
    bevelSegments: 2,
    curveSegments: 18,
  });
  beltGeo.translate(0, 0, -beltW * 0.5);
  const beltCore = new THREE.Mesh(beltGeo, mats.rubber);
  group.add(beltCore);

  // 2. Bastidor lateral gris grafito (fiel al perfil de las fotos: 4 ranuras + capuchón delantero + rueda trasera)
  const beamShape = new THREE.Shape();
  const bx = 24.5 * MM;
  const by0 = 3.8 * MM;
  const by1 = 15.8 * MM;
  beamShape.moveTo(-bx, by0);
  beamShape.lineTo(bx, by0);
  beamShape.absarc(bx, (by0 + by1) * 0.5, (by1 - by0) * 0.5, -Math.PI * 0.5, Math.PI * 0.5, false);
  beamShape.lineTo(-bx, by1);
  beamShape.absarc(-bx, (by0 + by1) * 0.5, (by1 - by0) * 0.5, Math.PI * 0.5, Math.PI * 1.5, false);
  beamShape.closePath();

  const beamGeo = new THREE.ExtrudeGeometry(beamShape, {
    depth: frameW,
    bevelEnabled: true,
    bevelThickness: 0.4 * MM,
    bevelSize: 0.35 * MM,
    bevelSegments: 2,
    curveSegments: 14,
  });
  beamGeo.translate(0, 0, -frameW * 0.5);
  const sideBeam = new THREE.Mesh(beamGeo, mats.darkGray);
  sideBeam.position.z = zSideSign * 2.2 * MM;
  group.add(sideBeam);

  // 4 ranuras rectangulares características en la cara exterior del bastidor
  const slotGeo = new THREE.BoxGeometry(3.2 * MM, 6.2 * MM, 0.9 * MM);
  const slotXs = [-14.0, -5.0, 4.0, 13.0];
  for (const sx of slotXs) {
    const slot = new THREE.Mesh(slotGeo, mats.charcoal);
    slot.position.set(sx * MM, 9.8 * MM, zSideSign * (frameW * 0.5 + 2.3 * MM));
    group.add(slot);
  }

  // Rueda motriz trasera circular prominente con anillo exterior y tornillo metálico central
  const rearHub = new THREE.Group();
  rearHub.position.set(-cx, cy, zSideSign * (frameW * 0.5 + 1.9 * MM));
  const outerRim = new THREE.Mesh(
    new THREE.CylinderGeometry(7.2 * MM, 7.6 * MM, 2.6 * MM, 20),
    mats.darkGray
  );
  outerRim.rotation.x = Math.PI / 2;
  const innerRing = new THREE.Mesh(
    new THREE.CylinderGeometry(4.6 * MM, 4.6 * MM, 2.9 * MM, 16),
    mats.charcoal
  );
  innerRing.rotation.x = Math.PI / 2;
  const hubScrew = new THREE.Mesh(
    new THREE.CylinderGeometry(2.1 * MM, 2.1 * MM, 3.3 * MM, 12),
    mats.steel
  );
  hubScrew.rotation.x = Math.PI / 2;
  const hubCross = new THREE.Mesh(
    new THREE.BoxGeometry(2.8 * MM, 0.5 * MM, 3.5 * MM),
    mats.charcoal
  );
  rearHub.add(outerRim, innerRing, hubScrew, hubCross);
  group.add(rearHub);

  // Rueda tensora delantera
  const frontHub = new THREE.Group();
  frontHub.position.set(cx, cy, zSideSign * (frameW * 0.5 + 1.5 * MM));
  const fRim = new THREE.Mesh(
    new THREE.CylinderGeometry(5.6 * MM, 5.8 * MM, 2.2 * MM, 16),
    mats.darkGray
  );
  fRim.rotation.x = Math.PI / 2;
  const fPin = new THREE.Mesh(
    new THREE.CylinderGeometry(1.8 * MM, 1.8 * MM, 2.6 * MM, 12),
    mats.charcoal
  );
  fPin.rotation.x = Math.PI / 2;
  frontHub.add(fRim, fPin);
  group.add(frontHub);

  // 3. 24 zapatas/tacos de goma animables alrededor del perímetro
  const CLEAT_COUNT = 24;
  const cleatGeo = new THREE.BoxGeometry(3.8 * MM, 1.45 * MM, (DIMS_MM.TRACK_BELT_WIDTH + 0.5) * MM);
  const cleats = [];
  for (let i = 0; i < CLEAT_COUNT; i += 1) {
    const pad = new THREE.Mesh(cleatGeo, mats.rubberCleat);
    group.add(pad);
    cleats.push(pad);
  }

  enableShadows(group, true, true);

  const straight = cx * 2;
  const perim = 2 * straight + 2 * Math.PI * r;

  function updatePhase(phaseM) {
    const spacing = perim / CLEAT_COUNT;
    for (let i = 0; i < CLEAT_COUNT; i += 1) {
      const p = sampleTrackLoop(phaseM + i * spacing);
      cleats[i].position.set(p.x, p.y, 0);
      cleats[i].rotation.z = p.rotZ;
    }
    const wheelAngle = -phaseM / r;
    rearHub.rotation.z = wheelAngle;
    frontHub.rotation.z = wheelAngle;
  }

  updatePhase(0);
  return { group, updatePhase };
}

/**
 * Construye la cabina BLANCA característica de la 970 TRUCK con parabrisas inclinado,
 * jaula protectora gris oscuro de 5 barras (FOPS/ROPS), ventanas oscuras y LED amarillo en techo.
 */
function buildWhiteCab(mats) {
  const cab = new THREE.Group();
  cab.name = NODE_NAMES.CAB;

  const cabW = DIMS_MM.CAB_WIDTH * MM; // 17.5 mm en Z

  // Silueta lateral inclinada de la cabina blanca (X: -2 .. +22 mm, Y: 5.5 .. 28.8 mm)
  const cabShape = new THREE.Shape();
  cabShape.moveTo(-2.5 * MM, 5.5 * MM);
  cabShape.lineTo(22.0 * MM, 5.5 * MM);
  cabShape.lineTo(22.5 * MM, 14.0 * MM);
  cabShape.lineTo(16.8 * MM, 28.5 * MM);
  cabShape.lineTo(-2.5 * MM, 28.5 * MM);
  cabShape.closePath();

  const cabGeo = new THREE.ExtrudeGeometry(cabShape, {
    depth: cabW,
    bevelEnabled: true,
    bevelThickness: 0.7 * MM,
    bevelSize: 0.55 * MM,
    bevelSegments: 2,
  });
  cabGeo.translate(0, 0, -cabW * 0.5);
  const cabShell = new THREE.Mesh(cabGeo, mats.cabWhite);
  cab.add(cabShell);

  // Ventana lateral oscura (puerta frontal + ventana trasera en la cara exterior -Z)
  const winFront = new THREE.Mesh(
    new THREE.BoxGeometry(8.8 * MM, 11.2 * MM, 0.8 * MM),
    mats.glass
  );
  winFront.position.set(11.4 * MM, 19.6 * MM, -(cabW * 0.5 + 0.5 * MM));
  const winRear = new THREE.Mesh(
    new THREE.BoxGeometry(5.6 * MM, 11.2 * MM, 0.8 * MM),
    mats.glass
  );
  winRear.position.set(2.4 * MM, 19.6 * MM, -(cabW * 0.5 + 0.5 * MM));
  // Franja inferior de puerta en gris suave + manija
  const doorGroove = new THREE.Mesh(
    new THREE.BoxGeometry(10.2 * MM, 0.7 * MM, 0.6 * MM),
    mats.darkGray
  );
  doorGroove.position.set(10.8 * MM, 12.2 * MM, -(cabW * 0.5 + 0.55 * MM));
  const doorHandle = new THREE.Mesh(
    new THREE.BoxGeometry(2.2 * MM, 0.9 * MM, 0.9 * MM),
    mats.charcoal
  );
  doorHandle.position.set(7.6 * MM, 13.8 * MM, -(cabW * 0.5 + 0.65 * MM));
  cab.add(winFront, winRear, doorGroove, doorHandle);

  // Parabrisas oscuro frontal (inclinado detrás de la jaula)
  const windshield = new THREE.Mesh(
    new THREE.BoxGeometry(0.9 * MM, 13.8 * MM, 14.2 * MM),
    mats.glass
  );
  windshield.position.set(19.6 * MM, 21.0 * MM, 0);
  windshield.rotation.z = 0.37;
  cab.add(windshield);

  // Techo gris oscuro texturizado + visera delantera
  const roof = new THREE.Mesh(
    new THREE.BoxGeometry(20.4 * MM, 1.8 * MM, (DIMS_MM.CAB_WIDTH + 0.6) * MM),
    mats.darkGray
  );
  roof.position.set(7.2 * MM, 29.4 * MM, 0);
  cab.add(roof);

  // JAULA PROTECTORA FRONTAL GRIS OSCURO (5 barras verticales + marco, rasgo clave de la 970)
  const cage = new THREE.Group();
  cage.name = NODE_NAMES.CAB_CAGE;
  const barCount = 5;
  const cageSpanZ = 14.2 * MM;
  for (let i = 0; i < barCount; i += 1) {
    const zPos = -cageSpanZ * 0.5 + (i / (barCount - 1)) * cageSpanZ;
    const vBar = new THREE.Mesh(
      new THREE.BoxGeometry(1.1 * MM, 19.5 * MM, 1.05 * MM),
      mats.darkGray
    );
    vBar.position.set(21.4 * MM, 17.5 * MM, zPos);
    vBar.rotation.z = 0.28;
    cage.add(vBar);
  }
  // Travesaños horizontales superior, medio e inferior de la jaula
  const topCross = new THREE.Mesh(
    new THREE.BoxGeometry(1.5 * MM, 1.4 * MM, 16.2 * MM),
    mats.darkGray
  );
  topCross.position.set(18.6 * MM, 27.1 * MM, 0);
  const midCross = new THREE.Mesh(
    new THREE.BoxGeometry(1.5 * MM, 1.3 * MM, 16.4 * MM),
    mats.darkGray
  );
  midCross.position.set(22.4 * MM, 15.0 * MM, 0);
  const lowBumper = new THREE.Mesh(
    new THREE.BoxGeometry(2.8 * MM, 4.6 * MM, 16.8 * MM),
    mats.darkGray
  );
  lowBumper.position.set(23.1 * MM, 8.6 * MM, 0);
  // Barras protectoras sobre el techo frontal (FOPS)
  for (let i = 0; i < 4; i += 1) {
    const zPos = -6.0 * MM + i * 4.0 * MM;
    const roofBar = new THREE.Mesh(
      new THREE.BoxGeometry(7.2 * MM, 0.8 * MM, 0.8 * MM),
      mats.charcoal
    );
    roofBar.position.set(14.0 * MM, 30.5 * MM, zPos);
    cage.add(roofBar);
  }
  cage.add(topCross, midCross, lowBumper);
  cab.add(cage);

  // BALIZA LED AMARILLA EN EL TECHO (conectada a comando 09 · LUZ_LED)
  const ledGroup = new THREE.Group();
  ledGroup.name = NODE_NAMES.CAB_LED;
  ledGroup.position.set(7.5 * MM, DIMS_MM.LED_BEACON_Y * MM, 0);

  const ledBase = new THREE.Mesh(
    new THREE.CylinderGeometry(2.0 * MM, 2.3 * MM, 1.2 * MM, 14),
    mats.charcoal
  );
  ledBase.position.y = -0.8 * MM;

  const ledDomeMat = new THREE.MeshStandardMaterial({
    color: 0xffd166,
    emissive: 0xffaa00,
    emissiveIntensity: 2.2,
    roughness: 0.18,
    metalness: 0.05,
  });
  const ledDome = new THREE.Mesh(
    new THREE.CylinderGeometry(1.65 * MM, 1.85 * MM, 2.2 * MM, 16),
    ledDomeMat
  );
  ledDome.position.y = 0.6 * MM;

  const ledLight = new THREE.PointLight(0xffbe0b, 0.12, 0.26, 2);
  ledLight.position.set(0, 3.6 * MM, 0);

  // Halo estrella cálido sobre la baliza LED para que el encendido/apagado sea 100 % evidente
  const haloCanvas = document.createElement("canvas");
  haloCanvas.width = 64;
  haloCanvas.height = 64;
  const hctx = haloCanvas.getContext("2d");
  const hg = hctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  hg.addColorStop(0, "rgba(255, 250, 210, 1)");
  hg.addColorStop(0.35, "rgba(253, 224, 71, 0.78)");
  hg.addColorStop(1, "rgba(253, 224, 71, 0)");
  hctx.fillStyle = hg;
  hctx.fillRect(0, 0, 64, 64);
  const ledHaloTex = new THREE.CanvasTexture(haloCanvas);
  ledHaloTex.colorSpace = THREE.SRGBColorSpace;
  const ledHaloSprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: ledHaloTex, transparent: true, opacity: 0.92, depthWrite: false })
  );
  ledHaloSprite.scale.set(18 * MM, 18 * MM, 1);
  ledHaloSprite.position.y = 1.6 * MM;

  ledGroup.add(ledBase, ledDome, ledLight, ledHaloSprite);
  cab.add(ledGroup);

  // Ubicar cabina en el lado izquierdo (-Z) de la plataforma
  cab.position.set(0, 0, -11.6 * MM);
  enableShadows(cab, true, true);

  return { cab, ledDomeMat, ledLight, ledHaloSprite, ledHaloTex };
}

/**
 * Construye el brazo principal (boom) curvo tipo cuello de cisne con calcomanía "TRUCK"
 * y bloque hidráulico lateral gris oscuro.
 */
function buildGooseneckBoom(mats, truckDecalMat) {
  const boom = new THREE.Group();
  boom.name = NODE_NAMES.BOOM;

  const thickness = 10.4 * MM;

  // Perfil curvo cuello de cisne exacto (origen en pivote plataforma -> codo -> pasador stick)
  const shape = new THREE.Shape();
  shape.moveTo(-4.8 * MM, -4.5 * MM);
  shape.lineTo(5.8 * MM, -4.2 * MM);
  shape.quadraticCurveTo(21.0 * MM, 10.0 * MM, 31.5 * MM, 24.5 * MM);
  shape.lineTo(69.5 * MM, 44.5 * MM);
  shape.absarc(DIMS_MM.BOOM_TIP_X * MM, DIMS_MM.BOOM_TIP_Y * MM, 5.2 * MM, -0.7, 2.35, false);
  shape.lineTo(27.0 * MM, 38.0 * MM);
  shape.quadraticCurveTo(10.0 * MM, 24.5 * MM, -5.2 * MM, 4.8 * MM);
  shape.absarc(0, 0, 5.4 * MM, 2.1, -2.1, false);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: 0.7 * MM,
    bevelSize: 0.55 * MM,
    bevelSegments: 2,
    curveSegments: 16,
  });
  geo.translate(0, 0, -thickness * 0.5);
  const boomMesh = new THREE.Mesh(geo, mats.amber);
  boom.add(boomMesh);

  // Pasadores metálicos en la base y punta del brazo principal
  const basePin = new THREE.Mesh(
    new THREE.CylinderGeometry(2.6 * MM, 2.6 * MM, (thickness + 3.4 * MM), 14),
    mats.steel
  );
  basePin.rotation.x = Math.PI / 2;
  const tipPin = new THREE.Mesh(
    new THREE.CylinderGeometry(2.4 * MM, 2.4 * MM, (thickness + 3.6 * MM), 14),
    mats.steel
  );
  tipPin.rotation.x = Math.PI / 2;
  tipPin.position.set(DIMS_MM.BOOM_TIP_X * MM, DIMS_MM.BOOM_TIP_Y * MM, 0);
  boom.add(basePin, tipPin);

  // Oreja superior para pistón del brazo secundario
  const topLug = new THREE.Mesh(
    new THREE.BoxGeometry(7.0 * MM, 5.8 * MM, 5.4 * MM),
    mats.amber
  );
  topLug.position.set(DIMS_MM.STICK_CYL_BASE_X * MM, DIMS_MM.STICK_CYL_BASE_Y * MM - 1.5 * MM, 0);
  boom.add(topLug);

  // Bloque rectangular gris característico en el costado del brazo (visible en fotos 2 y 3)
  const sideBlock = new THREE.Mesh(
    new THREE.BoxGeometry(5.6 * MM, 4.4 * MM, (thickness + 2.4 * MM)),
    mats.darkGray
  );
  sideBlock.position.set(34.0 * MM, 32.5 * MM, 0);
  sideBlock.rotation.z = 0.42;
  boom.add(sideBlock);

  // Calcomanía roja/negra "TRUCK" en AMBOS costados del tramo superior del brazo
  const slopeAngle = Math.atan2(
    DIMS_MM.BOOM_TIP_Y - DIMS_MM.BOOM_ELBOW_Y,
    DIMS_MM.BOOM_TIP_X - DIMS_MM.BOOM_ELBOW_X
  );
  const decalGeo = new THREE.PlaneGeometry(24.0 * MM, 6.2 * MM);
  const decalLeft = new THREE.Mesh(decalGeo, truckDecalMat);
  decalLeft.position.set(50.5 * MM, 41.2 * MM, -(thickness * 0.5 + 0.85 * MM));
  decalLeft.rotation.y = Math.PI;
  decalLeft.rotation.z = -slopeAngle;

  const decalRight = new THREE.Mesh(decalGeo, truckDecalMat);
  decalRight.position.set(50.5 * MM, 41.2 * MM, thickness * 0.5 + 0.85 * MM);
  decalRight.rotation.z = slopeAngle;
  boom.add(decalLeft, decalRight);

  // Anclajes exactos (nodos vacíos para resolver pistones sin deriva)
  const anchorBoomCylL = new THREE.Object3D();
  anchorBoomCylL.position.set(DIMS_MM.BOOM_CYL_ROD_X * MM, DIMS_MM.BOOM_CYL_ROD_Y * MM, -DIMS_MM.BOOM_CYL_OFFSET_Z * MM);
  const anchorBoomCylR = new THREE.Object3D();
  anchorBoomCylR.position.set(DIMS_MM.BOOM_CYL_ROD_X * MM, DIMS_MM.BOOM_CYL_ROD_Y * MM, DIMS_MM.BOOM_CYL_OFFSET_Z * MM);
  const anchorStickCylBase = new THREE.Object3D();
  anchorStickCylBase.position.set(DIMS_MM.STICK_CYL_BASE_X * MM, DIMS_MM.STICK_CYL_BASE_Y * MM, 0);
  boom.add(anchorBoomCylL, anchorBoomCylR, anchorStickCylBase);

  enableShadows(boom, true, true);
  return { boom, anchorBoomCylL, anchorBoomCylR, anchorStickCylBase };
}

/**
 * Construye el brazo secundario (stick) amarillo-ámbar ahusado con cuerno superior y eslabón H.
 */
function buildDipperStick(mats) {
  const stick = new THREE.Group();
  stick.name = NODE_NAMES.STICK;

  const thickness = 8.4 * MM;
  const L = DIMS_MM.STICK_LEN * MM;

  const shape = new THREE.Shape();
  shape.moveTo(-6.2 * MM, 12.2 * MM);
  shape.lineTo(2.0 * MM, 11.8 * MM);
  shape.lineTo(5.8 * MM, 1.5 * MM);
  shape.lineTo(3.4 * MM, -L);
  shape.absarc(0, -L, 3.4 * MM, 0, Math.PI, true);
  shape.lineTo(-5.8 * MM, -3.5 * MM);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: 0.55 * MM,
    bevelSize: 0.45 * MM,
    bevelSegments: 2,
  });
  geo.translate(0, 0, -thickness * 0.5);
  const stickMesh = new THREE.Mesh(geo, mats.amber);
  stick.add(stickMesh);

  // Pasador inferior stick -> cucharón
  const bPin = new THREE.Mesh(
    new THREE.CylinderGeometry(2.1 * MM, 2.1 * MM, (thickness + 3.2 * MM), 14),
    mats.steel
  );
  bPin.rotation.x = Math.PI / 2;
  bPin.position.set(0, -L, 0);
  stick.add(bPin);

  // Varillaje en H gris oscuro en el lomo exterior (+X) del stick (visible como en foto 3)
  const linkage = new THREE.Group();
  linkage.name = NODE_NAMES.BUCKET_LINKAGE;
  const hSideGeo = new THREE.BoxGeometry(11.5 * MM, 3.0 * MM, 1.8 * MM);
  const hLeft = new THREE.Mesh(hSideGeo, mats.darkGray);
  hLeft.position.set(4.6 * MM, -38.5 * MM, -4.6 * MM);
  hLeft.rotation.z = -0.25;
  const hRight = new THREE.Mesh(hSideGeo, mats.darkGray);
  hRight.position.set(4.6 * MM, -38.5 * MM, 4.6 * MM);
  hRight.rotation.z = -0.25;
  const hPin = new THREE.Mesh(
    new THREE.CylinderGeometry(2.0 * MM, 2.0 * MM, 11.4 * MM, 12),
    mats.charcoal
  );
  hPin.rotation.x = Math.PI / 2;
  hPin.position.set(DIMS_MM.BUCKET_LINK_PIN_X * MM, DIMS_MM.BUCKET_LINK_PIN_Y * MM, 0);
  linkage.add(hLeft, hRight, hPin);
  stick.add(linkage);

  // Anclajes exactos para pistón del stick y pistón del cucharón
  const anchorStickCylRod = new THREE.Object3D();
  anchorStickCylRod.position.set(DIMS_MM.STICK_CYL_ROD_X * MM, DIMS_MM.STICK_CYL_ROD_Y * MM, 0);
  const anchorBucketCylBase = new THREE.Object3D();
  anchorBucketCylBase.position.set(DIMS_MM.BUCKET_CYL_BASE_X * MM, DIMS_MM.BUCKET_CYL_BASE_Y * MM, 0);
  const anchorBucketCylRod = new THREE.Object3D();
  anchorBucketCylRod.position.set(DIMS_MM.BUCKET_LINK_PIN_X * MM, DIMS_MM.BUCKET_LINK_PIN_Y * MM, 0);
  stick.add(anchorStickCylRod, anchorBucketCylBase, anchorBucketCylRod);

  enableShadows(stick, true, true);
  return { stick, anchorStickCylRod, anchorBucketCylBase, anchorBucketCylRod };
}

/**
 * Construye el cucharón METÁLICO gris plateado con 5 dientes orientados HACIA LA CABINA
 * (excavación auténtica, idéntica a las fotografías de la 970 TRUCK).
 */
function buildMetallicBucket(mats) {
  const bucket = new THREE.Group();
  bucket.name = NODE_NAMES.BUCKET;

  const w = DIMS_MM.BUCKET_WIDTH * MM; // 19.5 mm
  const wallT = 1.6 * MM;

  // Perfil curvo con lomo redondeado al frente (+X) y boca + 5 dientes hacia la cabina (-X)
  const shellShape = new THREE.Shape();
  shellShape.moveTo(4.0 * MM, 1.5 * MM);
  shellShape.quadraticCurveTo(13.5 * MM, -6.5 * MM, 9.8 * MM, -15.5 * MM);
  shellShape.quadraticCurveTo(3.2 * MM, -20.5 * MM, -16.5 * MM, -12.8 * MM);
  shellShape.lineTo(-17.5 * MM, -10.6 * MM);
  shellShape.quadraticCurveTo(1.2 * MM, -17.4 * MM, 6.8 * MM, -13.2 * MM);
  shellShape.quadraticCurveTo(9.8 * MM, -6.5 * MM, 1.6 * MM, 0.2 * MM);
  shellShape.closePath();

  const shellGeo = new THREE.ExtrudeGeometry(shellShape, {
    depth: w,
    bevelEnabled: true,
    bevelThickness: 0.35 * MM,
    bevelSize: 0.3 * MM,
    bevelSegments: 2,
    curveSegments: 14,
  });
  shellGeo.translate(0, 0, -w * 0.5);
  const shellMesh = new THREE.Mesh(shellGeo, mats.bucketMetal);
  bucket.add(shellMesh);

  // Dos placas laterales triangulares cerrando los costados del cucharón
  const cheekShape = new THREE.Shape();
  cheekShape.moveTo(2.5 * MM, 0.5 * MM);
  cheekShape.quadraticCurveTo(11.0 * MM, -6.5 * MM, 8.0 * MM, -14.2 * MM);
  cheekShape.lineTo(-15.5 * MM, -11.8 * MM);
  cheekShape.lineTo(-5.8 * MM, -3.5 * MM);
  cheekShape.closePath();

  const cheekGeo = new THREE.ExtrudeGeometry(cheekShape, { depth: wallT, bevelEnabled: false });
  const cheekL = new THREE.Mesh(cheekGeo, mats.bucketMetal);
  cheekL.position.z = -w * 0.5;
  const cheekR = new THREE.Mesh(cheekGeo, mats.bucketMetal);
  cheekR.position.z = w * 0.5 - wallT;
  bucket.add(cheekL, cheekR);

  // Orejas superiores de anclaje al stick y biela oscura hacia el varillaje H (+X)
  const earGeo = new THREE.BoxGeometry(9.0 * MM, 5.2 * MM, 1.8 * MM);
  const earL = new THREE.Mesh(earGeo, mats.bucketMetal);
  earL.position.set(1.5 * MM, 1.2 * MM, -5.2 * MM);
  const earR = new THREE.Mesh(earGeo, mats.bucketMetal);
  earR.position.set(1.5 * MM, 1.2 * MM, 5.2 * MM);
  bucket.add(earL, earR);

  const linkRod = new THREE.Mesh(
    new THREE.BoxGeometry(7.6 * MM, 2.4 * MM, 6.2 * MM),
    mats.darkGray
  );
  linkRod.position.set(6.2 * MM, 3.6 * MM, 0);
  linkRod.rotation.z = 0.55;
  bucket.add(linkRod);

  // 5 DIENTES METÁLICOS afilados apuntando hacia la cabina (-X, idénticos a las fotos)
  const teethCount = DIMS_MM.BUCKET_TEETH_COUNT;
  const toothGeo = new THREE.ConeGeometry(1.45 * MM, 6.4 * MM, 4);
  toothGeo.rotateZ(Math.PI * 0.5 - 0.36);
  const spanZ = w - 3.6 * MM;
  for (let i = 0; i < teethCount; i += 1) {
    const zPos = -spanZ * 0.5 + (i / (teethCount - 1)) * spanZ;
    const tooth = new THREE.Mesh(toothGeo, mats.steel);
    tooth.position.set(-19.2 * MM, -10.8 * MM, zPos);
    bucket.add(tooth);
  }

  enableShadows(bucket, true, true);
  return bucket;
}

/**
 * Construye la réplica completa de la Excavadora RC 1:64 "970 TRUCK"
 * y devuelve los manejadores para aplicar cualquier pose cinemática sin deriva.
 */
export function buildExcavator970Model() {
  const texBodyLeft = createBody970SideTexture({ rightSide: false });
  const texBodyRight = createBody970SideTexture({ rightSide: true });
  const texTruck = createBoomTruckDecalTexture();
  const texRubber = createTrackRubberTexture();

  const mats = {
    amber: new THREE.MeshStandardMaterial({
      color: 0xf4a626,
      roughness: 0.28,
      metalness: 0.16,
    }),
    cabWhite: new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.24,
      metalness: 0.06,
    }),
    darkGray: new THREE.MeshStandardMaterial({
      color: 0x454b54,
      roughness: 0.44,
      metalness: 0.34,
    }),
    charcoal: new THREE.MeshStandardMaterial({
      color: 0x242830,
      roughness: 0.56,
      metalness: 0.28,
    }),
    rubber: new THREE.MeshStandardMaterial({
      color: 0x1d2026,
      map: texRubber,
      roughness: 0.84,
      metalness: 0.06,
    }),
    rubberCleat: new THREE.MeshStandardMaterial({
      color: 0x15181d,
      roughness: 0.86,
      metalness: 0.05,
    }),
    glass: new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.14,
      metalness: 0.45,
    }),
    bucketMetal: new THREE.MeshStandardMaterial({
      color: 0xaab3be,
      roughness: 0.26,
      metalness: 0.78,
    }),
    steel: new THREE.MeshStandardMaterial({
      color: 0xc8d0da,
      roughness: 0.22,
      metalness: 0.82,
    }),
    chrome: new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      roughness: 0.12,
      metalness: 0.90,
    }),
    bodySideLeft: new THREE.MeshStandardMaterial({
      map: texBodyLeft,
      roughness: 0.28,
      metalness: 0.14,
    }),
    bodySideRight: new THREE.MeshStandardMaterial({
      map: texBodyRight,
      roughness: 0.28,
      metalness: 0.14,
    }),
  };

  const truckDecalMat = new THREE.MeshStandardMaterial({
    map: texTruck,
    transparent: true,
    roughness: 0.35,
    metalness: 0.08,
    depthWrite: false,
  });

  // =========================================================================
  // 1. RAÍZ Y CHASIS INFERIOR + ORUGAS INDEPENDIENTES
  // =========================================================================
  const root = new THREE.Group();
  root.name = NODE_NAMES.ROOT;

  const chassis = new THREE.Group();
  chassis.name = NODE_NAMES.CHASSIS;
  root.add(chassis);

  const trackLeft = buildTrackAssembly(NODE_NAMES.TRACK_LEFT, -1, mats);
  trackLeft.group.position.z = -(DIMS_MM.TRACK_CENTER_SPACING * 0.5) * MM;

  const trackRight = buildTrackAssembly(NODE_NAMES.TRACK_RIGHT, 1, mats);
  trackRight.group.position.z = (DIMS_MM.TRACK_CENTER_SPACING * 0.5) * MM;

  chassis.add(trackLeft.group, trackRight.group);

  // Puente central en H gris oscuro con nervaduras frontales (como en foto 3)
  const bridge = new THREE.Mesh(
    new THREE.BoxGeometry(DIMS_MM.CHASSIS_BRIDGE_LEN * MM, 11.5 * MM, DIMS_MM.CHASSIS_BRIDGE_WIDTH * MM),
    mats.darkGray
  );
  bridge.position.set(0, 12.2 * MM, 0);
  chassis.add(bridge);

  for (let i = -2; i <= 2; i += 1) {
    const rib = new THREE.Mesh(
      new THREE.BoxGeometry(1.4 * MM, 8.8 * MM, 1.4 * MM),
      mats.charcoal
    );
    rib.position.set((DIMS_MM.CHASSIS_BRIDGE_LEN * 0.5 + 0.4) * MM, 12.0 * MM, i * 3.8 * MM);
    chassis.add(rib);
  }

  // Pedestal cilíndrico del anillo de giro
  const slewRing = new THREE.Mesh(
    new THREE.CylinderGeometry(DIMS_MM.SLEW_RING_RADIUS * MM, (DIMS_MM.SLEW_RING_RADIUS + 1.2) * MM, 6.8 * MM, 28),
    mats.darkGray
  );
  slewRing.name = NODE_NAMES.SLEW_RING;
  slewRing.position.set(0, 21.1 * MM, 0);
  chassis.add(slewRing);

  // =========================================================================
  // 2. PLATAFORMA GIRATORIA 360° ("970 TOP") + CABINA BLANCA + CAPÓ GRIS
  // =========================================================================
  const platform = new THREE.Group();
  platform.name = NODE_NAMES.PLATFORM;
  platform.position.set(0, DIMS_MM.SLEW_RING_TOP_Y * MM, 0);
  chassis.add(platform);

  const markerPlatform = createPivotMarker(0x0284c7);
  platform.add(markerPlatform);

  // Faldón inferior gris oscuro
  const skirt = new THREE.Mesh(
    new THREE.BoxGeometry(DIMS_MM.PLATFORM_LEN * MM, DIMS_MM.SKIRT_HEIGHT * MM, DIMS_MM.PLATFORM_WIDTH * MM),
    mats.darkGray
  );
  skirt.position.set(-7.0 * MM, DIMS_MM.SKIRT_HEIGHT * 0.5 * MM, 0);
  platform.add(skirt);

  // Cuerpo principal amarillo-ámbar trasero y lado derecho con textura "970 TOP" en ambos costados
  const bodyLen = 40.5 * MM; // x = -37.5 .. +3.0 mm
  const bodyH = DIMS_MM.BODY_HEIGHT * MM;
  const bodyW = 39.2 * MM;
  const bodyMaterials = [
    mats.amber,         // +X
    mats.amber,         // -X (trasera)
    mats.amber,         // +Y
    mats.darkGray,      // -Y
    mats.bodySideRight, // +Z (lado derecho)
    mats.bodySideLeft,  // -Z (lado izquierdo con "970 TOP")
  ];
  const mainBody = new THREE.Mesh(
    new THREE.BoxGeometry(bodyLen, bodyH, bodyW),
    bodyMaterials
  );
  mainBody.position.set(-17.2 * MM, (DIMS_MM.SKIRT_HEIGHT + DIMS_MM.BODY_HEIGHT * 0.5) * MM, 0);
  platform.add(mainBody);

  // Contrapeso trasero curvo amarillo-ámbar
  const counterweight = new THREE.Mesh(
    new THREE.CylinderGeometry(bodyW * 0.5, bodyW * 0.5, bodyH, 20, 1, false, Math.PI, Math.PI),
    mats.amber
  );
  counterweight.scale.set(0.32, 1, 1);
  counterweight.position.set(-37.4 * MM, (DIMS_MM.SKIRT_HEIGHT + DIMS_MM.BODY_HEIGHT * 0.5) * MM, 0);
  platform.add(counterweight);

  // Extensión frontal derecha amarilla (junto a la cabina blanca) + torre de anclaje del brazo
  const rightFrontBody = new THREE.Mesh(
    new THREE.BoxGeometry(21.0 * MM, 17.5 * MM, 21.0 * MM),
    mats.amber
  );
  rightFrontBody.position.set(11.5 * MM, (DIMS_MM.SKIRT_HEIGHT + 8.75) * MM, 9.1 * MM);
  platform.add(rightFrontBody);

  // Dos mejillas frontales para sujetar el pasador del brazo principal
  const cheekMountGeo = new THREE.BoxGeometry(10.5 * MM, 13.5 * MM, 2.2 * MM);
  const mountL = new THREE.Mesh(cheekMountGeo, mats.amber);
  mountL.position.set(20.0 * MM, 13.5 * MM, (DIMS_MM.BOOM_PIVOT_Z - 6.8) * MM);
  const mountR = new THREE.Mesh(cheekMountGeo, mats.amber);
  mountR.position.set(20.0 * MM, 13.5 * MM, (DIMS_MM.BOOM_PIVOT_Z + 6.8) * MM);
  platform.add(mountL, mountR);

  // Capó superior gris oscuro escalonado con barandales laterales y escape trasero
  const hood = new THREE.Group();
  hood.name = NODE_NAMES.HOOD;
  const hoodBase = new THREE.Mesh(
    new THREE.BoxGeometry(31.5 * MM, DIMS_MM.HOOD_HEIGHT * MM, 28.5 * MM),
    mats.darkGray
  );
  hoodBase.position.set(-18.0 * MM, (DIMS_MM.SKIRT_HEIGHT + DIMS_MM.BODY_HEIGHT + DIMS_MM.HOOD_HEIGHT * 0.5) * MM, 0);
  hood.add(hoodBase);

  // Escotillas/rejillas superiores sobre el capó
  for (let i = 0; i < 3; i += 1) {
    const vent = new THREE.Mesh(
      new THREE.BoxGeometry(6.8 * MM, 0.9 * MM, 18.0 * MM),
      mats.charcoal
    );
    vent.position.set((-28.0 + i * 9.5) * MM, (DIMS_MM.SKIRT_HEIGHT + DIMS_MM.BODY_HEIGHT + DIMS_MM.HOOD_HEIGHT + 0.35) * MM, 0);
    hood.add(vent);
  }

  // Barandales gris oscuro a ambos lados del capó (visibles en foto 3)
  for (const side of [-1, 1]) {
    const zRail = side * 16.5 * MM;
    const topRail = new THREE.Mesh(
      new THREE.CylinderGeometry(0.65 * MM, 0.65 * MM, 28.0 * MM, 8),
      mats.darkGray
    );
    topRail.rotation.z = Math.PI / 2;
    topRail.position.set(-18.5 * MM, 28.4 * MM, zRail);
    hood.add(topRail);

    for (const px of [-31.0, -21.5, -12.0, -5.0]) {
      const post = new THREE.Mesh(
        new THREE.CylinderGeometry(0.55 * MM, 0.55 * MM, 4.4 * MM, 8),
        mats.darkGray
      );
      post.position.set(px * MM, 26.2 * MM, zRail);
      hood.add(post);
    }
  }
  platform.add(hood);

  // Cabina blanca + jaula frontal + LED techo
  const { cab, ledDomeMat, ledLight, ledHaloSprite, ledHaloTex } = buildWhiteCab(mats);
  platform.add(cab);

  // =========================================================================
  // 3. CADENA CINEMÁTICA DEL BRAZO (PIVOTE BOOM -> PIVOTE STICK -> CUCHARÓN)
  // =========================================================================
  const boomPivot = new THREE.Group();
  boomPivot.name = NODE_NAMES.BOOM_PIVOT;
  boomPivot.position.set(
    DIMS_MM.BOOM_PIVOT_X * MM,
    DIMS_MM.BOOM_PIVOT_Y * MM,
    DIMS_MM.BOOM_PIVOT_Z * MM
  );
  platform.add(boomPivot);

  const markerBoom = createPivotMarker(0xec4899);
  boomPivot.add(markerBoom);

  const { boom, anchorBoomCylL, anchorBoomCylR, anchorStickCylBase } = buildGooseneckBoom(mats, truckDecalMat);
  boomPivot.add(boom);

  const stickPivot = new THREE.Group();
  stickPivot.name = NODE_NAMES.STICK_PIVOT;
  stickPivot.position.set(DIMS_MM.BOOM_TIP_X * MM, DIMS_MM.BOOM_TIP_Y * MM, 0);
  boom.add(stickPivot);

  const markerStick = createPivotMarker(0x9333ea);
  stickPivot.add(markerStick);

  const { stick, anchorStickCylRod, anchorBucketCylBase, anchorBucketCylRod } = buildDipperStick(mats);
  stickPivot.add(stick);

  const bucketPivot = new THREE.Group();
  bucketPivot.name = NODE_NAMES.BUCKET_PIVOT;
  bucketPivot.position.set(0, -DIMS_MM.STICK_LEN * MM, 0);
  stick.add(bucketPivot);

  const markerBucket = createPivotMarker(0x10b981);
  bucketPivot.add(markerBucket);

  const bucket = buildMetallicBucket(mats);
  bucketPivot.add(bucket);

  // =========================================================================
  // 4. CUATRO PISTONES HIDRÁULICOS DINÁMICOS ENTRE ANCLAJES REALES
  // =========================================================================
  const anchorPlatCylL = new THREE.Object3D();
  anchorPlatCylL.position.set(
    DIMS_MM.BOOM_CYL_BASE_X * MM,
    DIMS_MM.BOOM_CYL_BASE_Y * MM,
    (DIMS_MM.BOOM_PIVOT_Z - DIMS_MM.BOOM_CYL_OFFSET_Z) * MM
  );
  const anchorPlatCylR = new THREE.Object3D();
  anchorPlatCylR.position.set(
    DIMS_MM.BOOM_CYL_BASE_X * MM,
    DIMS_MM.BOOM_CYL_BASE_Y * MM,
    (DIMS_MM.BOOM_PIVOT_Z + DIMS_MM.BOOM_CYL_OFFSET_Z) * MM
  );
  platform.add(anchorPlatCylL, anchorPlatCylR);

  const pistonBoomL = createHydraulicPiston(
    NODE_NAMES.PISTON_BOOM_L,
    { barrelLenMm: 22.0, rodLenMm: 22.0, barrelRadiusMm: 2.1, rodRadiusMm: 1.15 },
    mats
  );
  const pistonBoomR = createHydraulicPiston(
    NODE_NAMES.PISTON_BOOM_R,
    { barrelLenMm: 22.0, rodLenMm: 22.0, barrelRadiusMm: 2.1, rodRadiusMm: 1.15 },
    mats
  );
  const pistonStick = createHydraulicPiston(
    NODE_NAMES.PISTON_STICK,
    { barrelLenMm: 29.0, rodLenMm: 29.0, barrelRadiusMm: 2.2, rodRadiusMm: 1.2 },
    mats
  );
  const pistonBucket = createHydraulicPiston(
    NODE_NAMES.PISTON_BUCKET,
    { barrelLenMm: 22.0, rodLenMm: 22.0, barrelRadiusMm: 1.85, rodRadiusMm: 1.05 },
    mats
  );

  platform.add(pistonBoomL.root, pistonBoomR.root, pistonStick.root, pistonBucket.root);
  enableShadows(platform, true, true);
  enableShadows(chassis, true, true);

  // Vectores reutilizables para actualizar pistones con 0 asignaciones en tiempo real
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vDir = new THREE.Vector3();
  const vNegDir = new THREE.Vector3();

  function alignPiston(piston, anchorA, anchorB) {
    anchorA.getWorldPosition(vA);
    anchorB.getWorldPosition(vB);
    platform.worldToLocal(vA);
    platform.worldToLocal(vB);

    vDir.subVectors(vB, vA);
    const len = vDir.length();
    if (len < 1e-5) return;
    vDir.divideScalar(len);
    vNegDir.copy(vDir).negate();

    piston.barrelPivot.position.copy(vA);
    piston.barrelPivot.quaternion.setFromUnitVectors(UP_Y, vDir);

    piston.rodPivot.position.copy(vB);
    piston.rodPivot.quaternion.setFromUnitVectors(UP_Y, vNegDir);
  }

  const pivotMarkers = [markerPlatform, markerBoom, markerStick, markerBucket];

  function applyPose(pose) {
    chassis.position.set(pose.x || 0, 0, pose.z || 0);
    chassis.rotation.y = pose.yawChasis || 0;

    platform.rotation.y = pose.yawPlataforma || 0;
    boomPivot.rotation.z = pose.boomPitch || 0;
    stickPivot.rotation.z = pose.stickPitch || 0;
    bucketPivot.rotation.z = pose.bucketPitch || 0;

    trackLeft.updatePhase(pose.trackLeftPhase || 0);
    trackRight.updatePhase(pose.trackRightPhase || 0);

    // Sincronizar baliza LED del techo con 09 · LUZ_LED
    const ledActive = pose.ledOn !== false;
    ledDomeMat.emissiveIntensity = ledActive ? 2.6 : 0.08;
    ledDomeMat.color.setHex(ledActive ? 0xffd166 : 0x7c6334);
    ledLight.intensity = ledActive ? 0.12 : 0;
    ledHaloSprite.visible = ledActive;

    // Resolver transformaciones globales y alinear los 4 pistones entre sus pasadores reales
    root.updateMatrixWorld(true);
    alignPiston(pistonBoomL, anchorPlatCylL, anchorBoomCylL);
    alignPiston(pistonBoomR, anchorPlatCylR, anchorBoomCylR);
    alignPiston(pistonStick, anchorStickCylBase, anchorStickCylRod);
    alignPiston(pistonBucket, anchorBucketCylBase, anchorBucketCylRod);
  }

  function setPivotHelpersVisible(visible) {
    const show = Boolean(visible);
    for (const m of pivotMarkers) m.visible = show;
  }

  function dispose() {
    texBodyLeft.dispose();
    texBodyRight.dispose();
    texTruck.dispose();
    texRubber.dispose();
    ledHaloTex.dispose();
    root.traverse((obj) => {
      if (obj.isMesh || obj.isSprite) {
        obj.geometry?.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material?.dispose();
      }
    });
  }

  return {
    root,
    nodes: {
      root,
      chassis,
      trackLeft: trackLeft.group,
      trackRight: trackRight.group,
      slewRing,
      platform,
      cab,
      boomPivot,
      boom,
      stickPivot,
      stick,
      bucketPivot,
      bucket,
      pistonBoomL: pistonBoomL.root,
      pistonBoomR: pistonBoomR.root,
      pistonStick: pistonStick.root,
      pistonBucket: pistonBucket.root,
    },
    applyPose,
    setPivotHelpersVisible,
    dispose,
  };
}
