# CalTrack

**Scan it. Track it. Reach your goals.**

Aplicación web para registrar calorías y nutrientes: escaneas el código de barras de un producto con la cámara, se obtienen sus datos nutricionales de Open Food Facts, confirmas la porción y las calorías y macros se añaden a tu diario.

Implementa el **prototipo núcleo** de la propuesta (CalTrack Project Proposal), con la arquitectura y las tecnologías que allí se indican.

> Flujo terminado (*definition of done*): escanear un producto → confirmar la porción → registrar calorías y macros → ver el progreso del día.

---

## Arquitectura

```
Navegador (HTML5 + TypeScript + CSS, BarcodeDetector / ZXing, fetch + async/await)
        │  HTTPS / REST
        ▼
API Gateway · Node.js + Express  (punto de entrada, JWT, identidad, OpenAPI, sirve el cliente)
        │  REST interno (X-Internal-Token + X-User-Id)
        ├──────────────► Nutrition & Diary Service · Python + FastAPI
        │                 diario CRUD, cálculo de porciones, totales, objetivos, historial
        └──────────────► Product Catalog Service · Node.js
                          búsqueda por código, normalización, caché, ScanEvent
                                   │  REST externo / JSON
                                   ▼
                          Open Food Facts  GET /api/v2/product/{barcode}.json

PostgreSQL · un esquema por servicio: identity (gateway) · diary (Python) · catalog (Node)
```

| Capa | Tecnología | Carpeta |
|---|---|---|
| Cliente web | HTML5 + TypeScript + CSS; BarcodeDetector con fallback ZXing | `web/` |
| Red en el navegador | `fetch()` + async/await + API de cámara (`getUserMedia`) | `web/src/api.ts`, `web/src/scanner.ts` |
| API Gateway | Node.js + Express | `gateway/` |
| Servicio de dominio | Python + FastAPI | `diary-service/` |
| Servicio de integración de productos | Node.js | `catalog-service/` |
| Datos persistentes | PostgreSQL | esquemas `identity`, `diary`, `catalog` |
| Contratos API | REST + OpenAPI 3.x | `/api/v1/openapi.json`, `/api/docs` |
| Ejecución y entrega | Docker + CI/CD | `docker-compose.yml`, `.github/workflows/ci.yml` |

### Modelo de datos

| Tabla | Propietario | Campos |
|---|---|---|
| `identity.users` | Gateway | id, email, password_hash, created_at |
| `diary.daily_goals` | Diary (Python) | id, user_id, target_calories, target_protein_g, target_carbs_g, target_fat_g, created_at |
| `diary.food_log_entries` | Diary (Python) | id, user_id, product_id, food_name, portion_grams, meal_type, calories_kcal, protein_g, carbs_g, fat_g, logged_at |
| `diary.custom_foods` | Diary (Python) | id, user_id, food_name, kcal_100g, protein_100g, carbs_100g, fat_100g, created_at, updated_at |
| `catalog.food_products` | Catalog (Node) | id, barcode (único), product_name, brand, serving_size, serving_quantity_g, kcal_100g, protein_100g, carbs_100g, fat_100g, source, fetched_at |
| `catalog.scan_events` | Catalog (Node) | id, user_id, barcode, lookup_status, scanned_at |

Cada servicio crea sus propias tablas al arrancar.

---

## Ejecutar con Docker (recomendado)

Requisitos: Docker Desktop (o Docker Engine con Compose v2).

```bash
cp .env.example .env        # cambia JWT_SECRET, INTERNAL_TOKEN y POSTGRES_PASSWORD
docker compose up --build
```

Abre **http://localhost:8080**, crea una cuenta y empieza a escanear.

- Documentación interactiva de la API: http://localhost:8080/api/docs
- Contrato OpenAPI 3.1: http://localhost:8080/api/v1/openapi.json
- Solo se publica el puerto del gateway; PostgreSQL y los servicios internos quedan en la red interna de Docker.

> **Cámara:** los navegadores solo permiten la cámara en `https://` o en `localhost`. En el ordenador funciona en `http://localhost:8080`. Para probar desde el móvil hace falta servir la app por HTTPS (por ejemplo, detrás de un proxy con certificado). Si no hay cámara, se puede escribir el código de barras a mano.

## Ejecutar sin Docker (desarrollo)

Requisitos: Node.js 20+, Python 3.12+, PostgreSQL 14+ con una base de datos `caltrack`.

```bash
# 0. Base de datos
createuser -P caltrack            # contraseña: caltrack
createdb -O caltrack caltrack

# 1. Cliente web (compila TypeScript a web/dist y copia ZXing a web/vendor)
cd web && npm install && npm run build && cd ..

# 2. Servicio de diario (Python + FastAPI) → puerto 8001
cd diary-service
python -m venv .venv && source .venv/bin/activate     # Windows: .venv\Scripts\activate
pip install -r requirements.txt
DATABASE_URL=postgresql://caltrack:caltrack@localhost:5432/caltrack uvicorn app.main:app --port 8001
# (otra terminal)

# 3. Servicio de catálogo (Node.js) → puerto 4001
cd catalog-service && npm install
DATABASE_URL=postgres://caltrack:caltrack@localhost:5432/caltrack npm start
# (otra terminal)

# 4. Gateway (Node.js + Express) → puerto 8080, sirve también el cliente web
cd gateway && npm install
DATABASE_URL=postgres://caltrack:caltrack@localhost:5432/caltrack npm start
```

Abre http://localhost:8080. Si defines `INTERNAL_TOKEN`, usa el mismo valor en los tres servicios.

### Variables de entorno

| Variable | Servicio | Por defecto | Uso |
|---|---|---|---|
| `DATABASE_URL` | todos | `…@localhost:5432/caltrack` | Conexión PostgreSQL |
| `JWT_SECRET` | gateway | secreto de desarrollo | Firma de los JWT (≥ 32 caracteres; obligatorio con `NODE_ENV=production`) |
| `JWT_EXPIRES_IN` | gateway | `1h` | Duración del token (JWT de vida corta) |
| `INTERNAL_TOKEN` | todos | — | Secreto compartido entre gateway y servicios internos |
| `DIARY_SERVICE_URL` / `CATALOG_SERVICE_URL` | gateway | `http://localhost:8001` / `:4001` | Servicios internos |
| `OFF_BASE_URL` | catalog | `https://world.openfoodfacts.org` | Open Food Facts |
| `OFF_USER_AGENT` | catalog | `CalTrack/0.1 …` | Open Food Facts pide identificar la app |
| `OFF_TIMEOUT_MS` | catalog | `5000` | Timeout por intento (2 reintentos) |
| `PRODUCT_CACHE_TTL_HOURS` | catalog | `168` | Validez de la caché de productos |

---

## Tests

Necesitan una base PostgreSQL en `DATABASE_URL` (los tests de integración se omiten si no está definida).

```bash
export DATABASE_URL=postgresql://caltrack:caltrack@localhost:5432/caltrack
cd catalog-service && npm test              # node:test — validación de códigos, normalización, caché, errores
cd gateway && npm test                      # node:test — registro/login, JWT, enriquecimiento, OpenAPI
cd diary-service && pip install -r requirements-dev.txt && pytest   # cálculo, CRUD, propiedad, validación, dashboard
cd web && npm run typecheck                 # comprobación de tipos TypeScript
```

La CI de GitHub Actions (`.github/workflows/ci.yml`) ejecuta todo lo anterior con un PostgreSQL de servicio, construye las tres imágenes Docker y, en `main`, las publica en GitHub Container Registry.

---

## API pública (gateway, `/api/v1`)

JSON de entrada y salida. Todos los errores tienen la misma forma: `{ "error": { "code", "message", "details?" } }`.

| Verbo | Ruta | Uso |
|---|---|---|
| POST | `/auth/register` | Crear cuenta |
| POST | `/auth/login` | Obtener token de acceso |
| GET | `/products/barcode/{code}` | Buscar producto por código EAN/UPC |
| GET | `/food-logs?date=&tz=` | Listar entradas del diario |
| POST | `/food-logs` | Crear entrada (con `product_id` o manual) |
| GET · PATCH · DELETE | `/food-logs/{id}` | Ver, cambiar porción/hora/comida, borrar |
| GET · POST | `/goals` | Ver / crear o actualizar objetivos diarios |
| GET · POST · DELETE | `/custom-foods` | Alimentos introducidos a mano (alternativa si no se encuentra el producto) |
| GET · POST | `/dashboard/today` | Totales de calorías y macros, restante, por comida, últimos 7 días, escaneos |
| GET | `/account/export` | Exportar todos los datos (JSON) |
| DELETE | `/account` | Borrar cuenta y datos (pide contraseña) |

Todas las rutas salvo `auth` necesitan `Authorization: Bearer <token>`; cada consulta se limita al usuario autenticado.

## Cómo se cubren los puntos de la propuesta

- **Diario CRUD:** crear, editar (porción, hora, comida) y borrar entradas; agrupadas por comida.
- **Escaneo de códigos:** `BarcodeDetector` nativo si el navegador lo admite (EAN-13, EAN-8, UPC-A, UPC-E); si no, ZXing se carga bajo demanda. Se exige la misma lectura dos veces seguidas antes de aceptar el código.
- **Búsqueda nutricional:** adaptador de Open Food Facts v2 con timeout, reintentos limitados y caché en PostgreSQL; si el proveedor cae, se sirve la caché (aunque esté caducada).
- **Normalización:** nombre, marca, ración, energía en kcal (convierte kJ), proteínas, hidratos y grasas por 100 g; si solo hay valores por ración, los pasa a 100 g. Los campos que faltan se marcan y el usuario puede completarlos o corregirlos.
- **Cálculo de calorías y macros:** lo hace el servicio Python a partir de los valores por 100 g y los gramos confirmados; es la fuente de verdad.
- **Dashboard e historial:** totales del día frente al objetivo, macros, reparto por comida, últimas entradas, últimos 7 días y escaneos del día. El diario permite navegar por días.
- **Cuentas y persistencia:** contraseñas con hash bcrypt, JWT de vida corta, perfiles, objetivos y diario en PostgreSQL.
- **Validación de entrada:** formato y dígito de control del código de barras, porción (0–5000 g), valores nutricionales (kcal ≤ 900, macros ≤ 100 g por 100 g), zona horaria IANA.
- **Si no hay producto:** formulario manual, con opción de guardarlo en "My foods".
- **Privacidad:** solo se guardan cuenta, diario, objetivos y escaneos; la cámara se pide solo al escanear; exportación y borrado de cuenta.

**No incluido** (marcado como *opcional* en la propuesta): resúmenes con IA, planificación de comidas, integraciones con wearables, analítica de tendencias, localización y `WeightEntry`.

Los datos nutricionales son estimaciones y no constituyen consejo médico. Datos de productos de [Open Food Facts](https://world.openfoodfacts.org) bajo licencia ODbL.
