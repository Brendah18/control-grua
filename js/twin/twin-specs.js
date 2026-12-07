/**
 * @file twin-specs.js
 * Especificación geométrica, escala real 1:64, pivotes, límites articulares,
 * supuestos declarados y tabla de medidas/desviaciones de la excavadora física
 * específica: Excavadora RC 1:64 "970 TOP / TRUCK" (11 canales, 2.4 GHz, ESP8266).
 *
 * SISTEMA DE COORDENADAS (mano derecha, Three.js, unidades métricas reales: 1 u = 1 m):
 *   +X = Frente (hacia parabrisas y brazo en pose inicial yaw=0)
 *   +Y = Arriba (plano del suelo Y = 0.000 m)
 *   +Z = Derecha del vehículo (-Z = Izquierda, lado de la cabina blanca)
 *
 * CONVENCIONES DE SIGNO:
 *   yawChasis     > 0 -> giro antihorario desde arriba (MOVER_IZQUIERDA, 05)
 *   yawPlataforma > 0 -> giro antihorario de cabina/plataforma (GIRAR_IZQUIERDA, 03)
 *   boomPitch     > 0 -> eleva brazo principal (SUBIR_BRAZO, 07)
 *   stickPitch    > 0 -> extiende brazo secundario hacia afuera (negativo pliega)
 *   bucketPitch   > 0 -> abre cucharón hacia afuera (negativo recoge/excava)
 */

export const MM = 0.001; // 1 mm = 0.001 m (escala métrica real 1:64)

/**
 * Supuestos dimensionales y cinemáticos declarados explícitamente
 * mientras el usuario no ingrese mediciones con regla física y cronómetro.
 */
export const DECLARED_ASSUMPTIONS = Object.freeze([
  "Escala comercial 1:64 inferida a partir de la fotografía de referencia en mano y ficha del modelo RC 11 canales '970 TRUCK'.",
  "Medidas en mm derivadas por proporción directa de las vistas 3/4 y perfil izquierdo aportadas (pendiente validación con regla física en 6 vistas).",
  "Velocidades lineales (55 mm/s) y angulares (65 °/s plataforma, 48 °/s brazo) son nominales seguras; requieren calibración cronometrada antes de operar REAL supervisado.",
  "El hardware ESP8266 actual no dispone de encoders/potenciómetros de posición: la pose del gemelo en REAL se etiqueta explícitamente como 'Pose estimada (sin sensores)'.",
  "Mapeo mecánico confirmado con el usuario y sketch_esp8266_excavadora.ino: 03/04 giran cabina (plataforma 360°), 05/06 giran orugas diferencialmente, 07/08 articulan brazo coordinado.",
]);

/**
 * Dimensiones nominales reales del modelo 1:64 "970 TRUCK" (en milímetros).
 */
export const DIMS_MM = Object.freeze({
  // Tren de rodaje y orugas
  TRACK_LENGTH: 76.0,
  TRACK_HEIGHT: 20.0,
  TRACK_BELT_WIDTH: 11.2,
  TRACK_CENTER_SPACING: 33.6, // centros en z = ±16.8 mm
  TOTAL_WIDTH: 44.8,
  WHEEL_RADIUS: 9.6,
  WHEEL_CENTER_X: 27.6,       // rueda delantera +27.6 mm, trasera -27.6 mm
  WHEEL_CENTER_Y: 10.0,
  CHASSIS_BRIDGE_LEN: 42.0,
  CHASSIS_BRIDGE_WIDTH: 23.0,
  SLEW_RING_RADIUS: 13.8,
  SLEW_RING_TOP_Y: 24.5,

  // Plataforma giratoria y contrapeso ("970 TOP")
  PLATFORM_LEN: 62.0,         // x = -38 .. +24 mm
  PLATFORM_WIDTH: 41.0,       // z = -20.5 .. +20.5 mm
  SKIRT_HEIGHT: 5.5,
  BODY_HEIGHT: 18.5,          // y local 5.5 .. 24.0 mm (top 48.5 mm mundo)
  HOOD_HEIGHT: 4.5,           // y local 24.0 .. 28.5 mm (top 53.0 mm mundo)

  // Cabina blanca con jaula protectora gris y LED superior
  CAB_LEN: 25.0,              // x local -2 .. +23 mm
  CAB_WIDTH: 17.5,            // z local -20.5 .. -3.0 mm (lado izquierdo)
  CAB_HEIGHT: 24.5,           // y local 5.5 .. 30.0 mm (techo a 54.5 mm mundo)
  LED_BEACON_Y: 31.8,         // baliza LED amarilla sobre techo

  // Cadena cinemática del brazo (en metros vía MM)
  BOOM_PIVOT_X: 21.0,
  BOOM_PIVOT_Y: 14.5,
  BOOM_PIVOT_Z: 7.5,          // desplazado a la derecha de la cabina blanca
  BOOM_ELBOW_X: 30.0,         // codo cuello de cisne (local boom)
  BOOM_ELBOW_Y: 33.0,
  BOOM_TIP_X: 67.0,           // pasador pivote brazo secundario (local boom)
  BOOM_TIP_Y: 49.0,           // cuerda L1 = sqrt(67^2 + 49^2) = 83.0 mm

  STICK_LEN: 48.0,            // del pasador boom-stick al pasador stick-cucharón
  STICK_HORN_Y: 11.5,         // oreja superior para pistón del stick

  BUCKET_DEPTH: 24.0,         // longitud pivote -> puntas de los 5 dientes
  BUCKET_WIDTH: 19.5,         // ancho exterior del cucharón metálico
  BUCKET_HEIGHT: 18.0,
  BUCKET_TEETH_COUNT: 5,

  // Anclajes reales de pistones hidráulicos (coordenadas locales)
  BOOM_CYL_BASE_X: 24.5,      // en plataforma
  BOOM_CYL_BASE_Y: 6.0,
  BOOM_CYL_OFFSET_Z: 5.4,     // 2 pistones gemelos a z = BOOM_PIVOT_Z ± 5.4 mm
  BOOM_CYL_ROD_X: 28.0,       // en brazo principal (local boom)
  BOOM_CYL_ROD_Y: 23.0,

  STICK_CYL_BASE_X: 19.0,     // sobre lomo del brazo principal (local boom)
  STICK_CYL_BASE_Y: 35.5,
  STICK_CYL_ROD_X: -3.5,      // en cuerno superior del brazo secundario (local stick)
  STICK_CYL_ROD_Y: 11.5,

  BUCKET_CYL_BASE_X: 7.2,     // espalda exterior (+X) superior del stick (visible en foto 3)
  BUCKET_CYL_BASE_Y: -2.5,
  BUCKET_LINK_PIN_X: 9.2,     // perno de balancín H en el frente exterior del stick
  BUCKET_LINK_PIN_Y: -39.0,
});

/**
 * Límites mecánicos seguros (en radianes) y pose inicial fiel a las fotografías.
 * Verificados para cero interpenetración contra suelo (Y >= 0), cabina y orugas.
 */
export const JOINT_LIMITS = Object.freeze({
  boomPitch: Object.freeze({ min: -0.78, max: 0.48, initial: -0.06, label: "Brazo Principal (Boom)" }),
  stickPitch: Object.freeze({ min: -0.82, max: 0.58, initial: -0.26, label: "Brazo Secundario (Stick)" }),
  bucketPitch: Object.freeze({ min: -0.88, max: 0.85, initial: -0.18, label: "Cucharón (5 dientes)" }),
  yawPlataforma: Object.freeze({ min: -Infinity, max: Infinity, initial: 0.0, continuous360: true, label: "Plataforma / Cabina (360°)" }),
  arenaLimitM: 0.42, // ±420 mm sobre mesa de trabajo para evitar salida de cámara
});

/**
 * Puntos clave del ciclo coordinado realista de excavación/elevación (07 SUBIR_BRAZO / 08 BAJAR_BRAZO).
 * `armProgress = 0` -> brazo bajado excavando a ras del suelo (sin atravesar Y=0).
 * `armProgress = 0.52` -> pose neutra de transporte idéntica a la foto comercial.
 * `armProgress = 1.0` -> brazo elevado descargando con cucharón abierto.
 */
export const ARM_CYCLE_KEYFRAMES = Object.freeze([
  Object.freeze({ t: 0.00, boomPitch: -0.68, stickPitch:  0.34, bucketPitch: -0.45 }), // Alcanza suelo abierto
  Object.freeze({ t: 0.28, boomPitch: -0.38, stickPitch: -0.06, bucketPitch:  0.22 }), // Recoge/cierra cucharón hacia cabina
  Object.freeze({ t: 0.52, boomPitch: -0.06, stickPitch: -0.26, bucketPitch: -0.18 }), // Pose neutra (foto real 970)
  Object.freeze({ t: 0.76, boomPitch:  0.24, stickPitch: -0.30, bucketPitch:  0.10 }), // Elevación media con carga
  Object.freeze({ t: 1.00, boomPitch:  0.46, stickPitch: -0.04, bucketPitch: -0.68 }), // Elevación máxima y descarga
]);

/**
 * Velocidades nominales (en escala métrica real 1:64) — marcadas como calibración pendiente.
 */
export const KINEMATIC_SPEEDS = Object.freeze({
  LINEAR_TRACK_MPS: 0.068,         // 68 mm/s en modo normal (100 % = x1.35)
  DIFF_TURN_RADPS: 1.15,           // ~66 °/s giro diferencial de orugas (05/06)
  CAB_YAW_RADPS: 1.25,             // ~71.6 °/s giro continuo de cabina 360° (03/04)
  ARM_CYCLE_PER_SEC: 0.34,         // ~2.94 s recorrido completo 0% -> 100%
  HIGH_SPEED_MULTIPLIER: 1.35,     // comando 12 CONTROL_REMOTO (70% <-> 100%)
  MAX_DT_SEC: 0.05,                // delta acotado contra saltos por cambio de pestaña
  TRACK_WHEEL_RADIUS_M: DIMS_MM.WHEEL_RADIUS * MM,
});

/**
 * Nombres estables de nodos en la jerarquía del grafo Three.js (requisito Fase 1).
 */
export const NODE_NAMES = Object.freeze({
  ROOT: "raiz_excavadora",
  CHASSIS: "chasis_base",
  TRACK_LEFT: "oruga_izq",
  TRACK_RIGHT: "oruga_der",
  SLEW_RING: "anillo_giro",
  PLATFORM: "plataforma_giratoria",
  CAB: "cabina",
  CAB_CAGE: "jaula_cabina",
  CAB_LED: "luz_led_techo",
  HOOD: "cubierta_motor",
  BOOM_PIVOT: "pivote_brazo_principal",
  BOOM: "brazo_principal",
  STICK_PIVOT: "pivote_brazo_secundario",
  STICK: "brazo_secundario",
  BUCKET_PIVOT: "pivote_cucharon",
  BUCKET: "cucharon",
  PISTON_BOOM_L: "piston_brazo_izq",
  PISTON_BOOM_R: "piston_brazo_der",
  PISTON_STICK: "piston_secundario",
  PISTON_BUCKET: "piston_cucharon",
  BUCKET_LINKAGE: "eslabon_h",
});

/**
 * Tabla oficial de medidas nominales del modelo 3D y desviaciones contra la referencia física.
 * Mientras no se capturen medidas físicas con regla, `fisicoMm` se marca explícitamente como null
 * y se informa la proporción verificada sobre las fotos aportadas (nunca se inventan mediciones).
 */
export const DIMENSIONAL_TABLE = Object.freeze([
  Object.freeze({ pieza: "Largo de oruga (extremo a extremo)",      modeloMm: 76.0,  fisicoMm: null, fuente: "Proporción foto perfil 1:64 (supuesto)" }),
  Object.freeze({ pieza: "Ancho total exterior de orugas",          modeloMm: 44.8,  fisicoMm: null, fuente: "Proporción foto frontal 1:64 (supuesto)" }),
  Object.freeze({ pieza: "Altura de oruga (suelo a corona)",        modeloMm: 20.0,  fisicoMm: null, fuente: "Proporción foto perfil 1:64 (supuesto)" }),
  Object.freeze({ pieza: "Ancho de cada banda de oruga",            modeloMm: 11.2,  fisicoMm: null, fuente: "Proporción foto 3/4 1:64 (supuesto)" }),
  Object.freeze({ pieza: "Largo de plataforma superior (970 TOP)",  modeloMm: 62.0,  fisicoMm: null, fuente: "Proporción foto perfil 1:64 (supuesto)" }),
  Object.freeze({ pieza: "Ancho de plataforma superior",            modeloMm: 41.0,  fisicoMm: null, fuente: "Proporción foto frontal 1:64 (supuesto)" }),
  Object.freeze({ pieza: "Altura al techo de cabina blanca",        modeloMm: 54.5,  fisicoMm: null, fuente: "Proporción foto 3/4 1:64 (supuesto)" }),
  Object.freeze({ pieza: "Cuerda brazo principal (pasador-pasador)",modeloMm: 83.0,  fisicoMm: null, fuente: "Proporción foto perfil 1:64 (supuesto)" }),
  Object.freeze({ pieza: "Largo brazo secundario (pasador-pasador)",modeloMm: 48.0,  fisicoMm: null, fuente: "Proporción foto perfil 1:64 (supuesto)" }),
  Object.freeze({ pieza: "Ancho / profundidad cucharón (5 dientes)",modeloMm: 24.0,  fisicoMm: null, fuente: "Proporción foto 3/4 1:64 (supuesto)" }),
  Object.freeze({ pieza: "Largo total en pose neutra",              modeloMm: 148.5, fisicoMm: null, fuente: "Cinemática directa FK en pose inicial" }),
]);

/**
 * Tabla real de los 13 comandos RDS mapeados a canales ESP8266 y actuación del Gemelo Digital.
 */
export const COMMAND_KINEMATICS_MAP = Object.freeze([
  Object.freeze({ id: 1,  codigo: "ADELANTE",          canalEsp: "T3 (Q3)",  actuacion3D: "Orugas izq + der hacia adelante (+X local)" }),
  Object.freeze({ id: 2,  codigo: "ATRAS",             canalEsp: "T2 (Q2)",  actuacion3D: "Orugas izq + der en reversa (-X local)" }),
  Object.freeze({ id: 3,  codigo: "GIRAR_IZQUIERDA",   canalEsp: "T4 (Q4)",  actuacion3D: "Rotación continua 360° de plataforma/cabina (+yawPlataforma)" }),
  Object.freeze({ id: 4,  codigo: "GIRAR_DERECHA",     canalEsp: "T1 (Q1)",  actuacion3D: "Rotación continua 360° de plataforma/cabina (-yawPlataforma)" }),
  Object.freeze({ id: 5,  codigo: "MOVER_IZQUIERDA",   canalEsp: "T11 (Q11)",actuacion3D: "Giro diferencial de orugas a la izquierda (vL < 0, vR > 0)" }),
  Object.freeze({ id: 6,  codigo: "MOVER_DERECHA",     canalEsp: "T10 (Q10)",actuacion3D: "Giro diferencial de orugas a la derecha (vL > 0, vR < 0)" }),
  Object.freeze({ id: 7,  codigo: "SUBIR_BRAZO",       canalEsp: "T8 (Q8)",  actuacion3D: "Elevación coordinada boom + stick + cucharón + pistones" }),
  Object.freeze({ id: 8,  codigo: "BAJAR_BRAZO",       canalEsp: "T9 (Q9)",  actuacion3D: "Descenso coordinado boom + stick + cucharón con tope suelo" }),
  Object.freeze({ id: 9,  codigo: "LUZ_LED",           canalEsp: "T14 (Q14)",actuacion3D: "Enciende / apaga baliza LED amarilla sobre techo de cabina" }),
  Object.freeze({ id: 10, codigo: "ACTIVAR_SONIDO",    canalEsp: "T15 (Q15)",actuacion3D: "Indicador visual de audio activo en cabina" }),
  Object.freeze({ id: 11, codigo: "DESACTIVAR_SONIDO", canalEsp: "T15 (Q15)",actuacion3D: "Indicador visual de audio silenciado" }),
  Object.freeze({ id: 12, codigo: "CONTROL_REMOTO",    canalEsp: "T12 (Q12)",actuacion3D: "Alterna velocidad nominal 70 % ↔ 100 % (x1.35)" }),
  Object.freeze({ id: 13, codigo: "DETENER",           canalEsp: "0x0000",   actuacion3D: "Parada prioritaria instantánea de todos los actuadores" }),
]);
