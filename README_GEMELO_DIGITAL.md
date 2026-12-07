# Práctica 5.4 — Gemelo Digital 3D Embebido en los 4 Controles (`EXCAVADORA IOT · 970 TRUCK 1:64`)

Gemelo Digital 3D articulado e integrado **directamente dentro de las 4 modalidades de control** de **`EXCAVADORA IOT`** (`CONTROL` 4.1, `VISIÓN CV ✨` 5.1, `SENSORES 📱` 5.2 y `VOZ IA 🎙️` 5.3) mediante un único panel WebGL re-acoplable, reutilizando las **21 APIs Python/FastAPI en AWS EC2**, **Amazon RDS MySQL** y **WebSockets Seguros (WSS)** sin página independiente ni duplicación de contratos.

---

## 1. Arquitectura y árbol de archivos

```text
frontend_control/
├─ index.html                         # Slots #twin-slot-{control,cv,sensores,voz} + panel WebGL único
├─ twin-phase1-validator.html         # Banco de inspección de Fase 1 (6 vistas, pivotes, tabla y .GLB)
├─ README_GEMELO_DIGITAL.md           # Documentación técnica y guía de validación/publicación
├─ tests/
│  └─ twin-tests.html                 # 18 pruebas unitarias (cinemática, anti-suelo, WSS y árbitro)
└─ js/
   ├─ app.js                          # Orquestador PlatformApp (acopla el Gemelo 3D en cada control)
   ├─ vendor/three/                   # Three.js r170 ESM local (OrbitControls, GLTFLoader, GLTFExporter)
   └─ twin/
      ├─ twin-specs.js                # Escala 1:64 (mm -> m), pivotes, límites, supuestos y tabla 13 cmd
      ├─ excavator-kinematics.js      # Cinemática pura (orugas diferenciales, 360°, ciclo 07/08, FK)
      ├─ excavator-textures.js        # Texturas Canvas 2D PBR ("970 TOP", "TRUCK" y plano ±30 cm numerado)
      ├─ excavator-model-970.js       # Réplica PBR glossy 1:64 (24 zapatas/oruga, 4 pistones, LED + halo)
      ├─ twin-viewer.js               # Visor PBR PMREM + cielo pastel + ejes X/Y/Z + flechas 3D + destellos
      ├─ twin-ws-sync.js              # Filtro id_vehiculo, deduplicación, sin replay, 3 capas trazabilidad
      ├─ twin-arbiter.js              # Árbitro único 4 entradas, STOP al cambiar, DEMO local vs REAL
      └─ twin-integration.js          # Re-acoplamiento en 4 pestañas, banner de acción y coordenadas cm/°
```

---

## 2. Tabla real de movimientos (13 comandos RDS ↔ ESP8266 ↔ Gemelo 3D)

| ID | Código RDS | Canal ESP8266 (`74HC595`) | Actuación en el Gemelo Digital 3D |
| :-: | :--- | :---: | :--- |
| `01` | `ADELANTE` | `T3 (Q3)` | Orugas izquierda y derecha hacia adelante (`+X` local) |
| `02` | `ATRAS` | `T2 (Q2)` | Orugas izquierda y derecha en reversa (`-X` local) |
| `03` | `GIRAR_IZQUIERDA` | `T4 (Q4)` | Rotación continua 360° de plataforma/cabina (`+yawPlataforma`) |
| `04` | `GIRAR_DERECHA` | `T1 (Q1)` | Rotación continua 360° de plataforma/cabina (`-yawPlataforma`) |
| `05` | `MOVER_IZQUIERDA` | `T11 (Q11)` | Giro diferencial de orugas a la izquierda (`vL < 0, vR > 0`) |
| `06` | `MOVER_DERECHA` | `T10 (Q10)` | Giro diferencial de orugas a la derecha (`vL > 0, vR < 0`) |
| `07` | `SUBIR_BRAZO` | `T8 (Q8)` | Elevación coordinada boom + stick + cucharón + 4 pistones |
| `08` | `BAJAR_BRAZO` | `T9 (Q9)` | Descenso coordinado con tope anti-interpenetración (`Y >= 1 mm`) |
| `09` | `LUZ_LED` | `T14 (Q14)` | Enciende/apaga baliza LED amarilla sobre el techo de cabina |
| `10` | `ACTIVAR_SONIDO` | `T15 (Q15)` | Estado sonoro activo en cabina |
| `11` | `DESACTIVAR_SONIDO` | `T15 (Q15)` | Estado sonoro silenciado |
| `12` | `CONTROL_REMOTO` | `T12 (Q12)` | Alterna velocidad nominal (`70 % ↔ 100 %`, multiplicador `×1.35`) |
| `13` | `DETENER` | `0x0000` | Parada prioritaria inmediata de todos los actuadores |

---

## 3. Supuestos declarados y medidas 1:64

- Escala nominal **1:64** inferida de las fotografías de referencia de la excavadora RC 11 canales **`970 TOP / TRUCK`** (`L_oruga = 76.0 mm`, `W_total = 44.8 mm`, `H_cabina = 54.5 mm`, `L_boom = 83.0 mm`, `L_stick = 48.0 mm`, `L_total_neutra = 148.5 mm`).
- Mientras no se introduzcan medidas con regla física y cronómetro de velocidades, la tabla marca explícitamente **`Físico: Por medir`** y el modo **`REAL`** permanece desarmado por defecto.
- Como el hardware ESP8266 actual no tiene encoders/sensores de ángulo, toda pose sincronizada por WSS se etiqueta explícitamente como **`Pose estimada (sin sensores en hardware)`**.

---

## 4. Seguridad, pruebas y publicación en GitHub Pages

- **DEMO Local (predeterminado):** animación 3D completa + secuencia **`DEMO 3D ✨`** sin generar tráfico REST ni escritura física. Incluye calibración segura de velocidades (`mm/s`, `°/s`, `%/s`) y carga/exportación binaria `.GLB` (`GLTFLoader` / `GLTFExporter`).
- **REAL Supervisado:** inicia **DESARMADO**; exige sesión autenticada Bearer/RBAC, API AWS disponible, WSS en línea, confirmación explícita de **watchdog físico y parada local independiente**, y habilitación manual. Ante pérdida de WSS desarma, detiene visualmente el modelo, intenta `DETENER` por REST y advierte si no se confirma. Reconexión sin replay.
- **Pruebas y mediciones reales verificadas:**
  - **Pruebas unitarias (`tests/twin-tests.html`):** **`18/18 PASS / 0 FAIL`** (cinemática, anti-suelo, pistones, calibración segura de velocidades, sincronización WSS y árbitro de 4 entradas).
  - **Rendimiento 3D en Chromium (`1366×768` y `390×844`):** `29–46 FPS` en render WebGL, `0` errores JS/WebGL, `0 px` desfase entre columnas y `0` desbordamiento horizontal.
  - **Conectividad AWS real de lectura (sin mover hardware):** `GET /` → HTTP `200` (`334 ms`), `GET /api/health/db` → HTTP `200` (`714 ms`, RDS `online`), `GET /api/vehiculos/1/comandos` → HTTP `200` (`1113 ms`, 13 comandos), handshake `WSS /ws/1` → `101 Switching Protocols` (`381 ms`, evento inicial `CONEXION_ESTABLECIDA` en `DETENER`).
- **Publicación Pages:** solo requiere subir la rama `main` del repositorio `frontend_control` (`control-grua`):
  ```powershell
  cd "c:\Users\brend\OneDrive\Documentos\10 Semestre\vehiculo_iot_api\frontend_control"
  git push origin main
  ```
