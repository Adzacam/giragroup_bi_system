# GiraGroup BI System

**Versión del sistema: 1.1**

Sistema de Inteligencia de Negocios con Procesamiento de Lenguaje Natural (BETO) y Cuadro de Mando Integral para GiraGroup Posgrado. Integra fuentes académicas, financieras y comerciales heterogéneas (Excel, CSV, Google Forms, Moodle) en un Data Warehouse en constelación, con revisión humana (HITL) de los casos dudosos, 23 indicadores en 4 perspectivas y pronóstico de demanda con Holt-Winters.

> Todo corre en Docker. En el equipo solo hacen falta **Git** y **Docker** (Docker Desktop con WSL2 en Windows).

**Este repositorio no contiene datos reales.** El corpus de BETO (`data/`) y los archivos de prueba (`uploads/test/`) están anonimizados o son sintéticos. Un clon nuevo arranca con las bases vacías y se llena subiendo archivos desde la propia aplicación (paso 6). En la interfaz, los datos personales (CI, correo, celular) se muestran censurados; los roles autorizados los muestran con el botón «Revelar».

Las ramas `sprint-1` a `sprint-6` guardan el estado del sistema al cierre de cada sprint; `main` es la versión 1.1 completa.

---

## Arquitectura

| Servicio (contenedor) | Función | Puerto en el host |
|---|---|---|
| `gateway` | Nginx: punto de entrada único y cabeceras de seguridad | **80** |
| `web` | Frontend React 18 + Vite (PWA) | **5173** |
| `api` | Monolito modular FastAPI: DataOps, pipeline, KPIs, forecast, catálogos, riesgos, reportes | 8000 |
| `auth-service` | Autenticación, 2FA por OTP y usuarios | interno (8001) |
| `notifications-service` | Notificaciones y WebSocket | interno (8002) |
| `audit-service` | Auditoría y observabilidad | interno (8004) |
| `pipeline` | Servidor de inferencia BETO (PyTorch) | interno (8006) |
| `db` | PostgreSQL 16: Data Warehouse (51 tablas y 10 vistas) | `127.0.0.1:5434` |
| `catalog_db` | PostgreSQL 16: catálogos institucionales 3NF | `127.0.0.1:5433` |

El frontend llama a rutas relativas `/api/...`; Vite las reenvía al gateway, y el gateway, a cada servicio.

---

## Instalación paso a paso

### Requisitos

| Recurso | Mínimo | Recomendado |
|---|---|---|
| Sistema operativo | Windows 10 22H2 / 11 (64 bits, con WSL2), Ubuntu 22.04+, macOS 13+ | Windows 11 o Ubuntu 24.04 |
| Memoria RAM | 8 GB | 16 GB |
| Disco libre | 30 GB (las imágenes de Docker ocupan unos 16 GB) | 50 GB en SSD |
| Red | Internet en la primera instalación | 20 Mbps o más |

Puertos libres en el equipo: **80, 5173, 8000, 5433 y 5434**. Si IIS, XAMPP o Skype usan el 80, detenlos antes.

### Paso 1. Instalar Docker y Git

- **Windows:** en PowerShell como administrador, `wsl --install` y reinicia si lo pide. Instala [Docker Desktop](https://www.docker.com/products/docker-desktop) con la opción «Use WSL 2», ábrelo y espera a que diga «Engine running». En *Settings → Resources* asigna al menos 6 GB de memoria. Instala [Git](https://git-scm.com).
- **Linux (Ubuntu/Debian):** `curl -fsSL https://get.docker.com | sudo sh`, luego `sudo usermod -aG docker $USER` y vuelve a iniciar sesión.
- **macOS:** instala Docker Desktop (Apple Silicon o Intel) y asigna 6 GB de memoria.

Comprueba:

```bash
docker --version
docker compose version
```

### Paso 2. Clonar el repositorio

Usa una ruta corta y sin tildes (por ejemplo `C:\GiraGroup`):

```bash
git clone https://github.com/Adzacam/giragroup_bi_system.git
cd giragroup_bi_system
```

### Paso 3. Crear el archivo `.env`

```bash
cp .env.example .env
```

En PowerShell: `Copy-Item .env.example .env`. Edítalo y cambia estos valores (la misma contraseña de base de datos en las tres líneas que la llevan):

| Variable | Qué poner |
|---|---|
| `POSTGRES_PASSWORD` | Una contraseña para PostgreSQL, sin `@` ni `:` |
| `DATABASE_URL` | `postgresql://giragroup_user:<la misma contraseña>@giragroup_db:5432/giragroup_db` |
| `CATALOG_DATABASE_URL` | `postgresql://giragroup_user:<la misma contraseña>@catalog_db:5432/giragroup_catalog_db` |
| `SECRET_KEY` | Texto aleatorio de 32 caracteres o más (firma las sesiones) |
| `PIPELINE_TOKEN_INTERNO` | Texto aleatorio (comunica la API con el servicio BETO) |
| `DEMO_PASSWORD` | **Agrega esta línea.** Será la contraseña de los 5 usuarios de demostración |
| `SMTP_HOST` | Déjalo vacío: el código OTP aparecerá en el log (ver «Inicio de sesión») |

Valores aleatorios: en Linux/macOS/Git Bash, `openssl rand -hex 32`; en PowerShell, `-join ((48..57)+(65..90)+(97..122) | Get-Random -Count 40 | % {[char]$_})`.

Si no defines `DEMO_PASSWORD`, la API genera una aleatoria en el primer arranque y la guarda en `.env`.

### Paso 4. Construir y arrancar

```bash
docker compose up -d --build
```

En Windows también puedes usar `iniciar_sistema.bat`, `apagar_sistema.bat` y `reconstruir_sistema.bat`.

La primera vez tarda entre 20 y 40 minutos: descarga imágenes, instala PyTorch, crea el esquema con `db/schema.sql`, aplica las migraciones al arrancar la API (deja las 51 tablas y 10 vistas) y siembra los usuarios iniciales. Las siguientes veces arranca en menos de un minuto. Comprueba que los 9 contenedores están `Up` (las dos bases, `healthy`):

```bash
docker compose ps
```

### Paso 5. Iniciar sesión

Abre http://localhost:5173 e ingresa con uno de estos correos y la contraseña de `DEMO_PASSWORD`:

| Correo | Rol | Qué ve |
|---|---|---|
| `admin_general@giragroup.local` | Administrador | Todo el sistema |
| `auditor_dataops@giragroup.local` | Auditor de calidad | Flujo DataOps, BETO y revisión |
| `dir_academica@giragroup.local` | Director académico | CMI y Área Académica |
| `analista_fin@giragroup.local` | Analista financiero | CMI y Área Financiera |
| `analista_mkt@giragroup.local` | Analista de marketing | CMI, captación y perfil |

El sistema pide después un código de 6 dígitos (segundo factor). Con `SMTP_HOST` vacío no se envía por correo: se imprime en el log del servicio de autenticación. Busca la línea «EMAIL OTP DESPACHADO … Código: ######»:

```bash
docker logs --tail 20 giragroup_auth_svc
```

### Paso 6. Cargar datos

El sistema arranca **sin datos** (el CMI aparece vacío). Para verlo funcionar con archivos de prueba sintéticos:

1. Entra como `auditor_dataops` o `admin_general` → **Flujo DataOps & BETO → ① Ingesta de Archivos**.
2. Sube los archivos de `uploads/test/` (por ejemplo `Base_Academica_ARCA_TEST.xlsx`, `BD_Cobranzas_giraGroup.xlsx`, `Inscripciones_Google_Forms_TEST.csv`). Si el sistema pide la escala de notas, elige «sobre 100».
3. Sigue los pasos **② Lectura de BETO**, **③ Revisión Humana** y consolida el lote.
4. Abre el **Cuadro de Mando Integral**, el **Área Académica** y el **Área Financiera**.

Para cargar tus propios libros (Excel, CSV, Google Forms o Moodle), usa el mismo flujo. Las copias de los lotes subidos quedan en `data/landing/` (no se versionan).

### Paso 7. Verificar

| Comprobación | Resultado esperado |
|---|---|
| http://localhost/api/v1/health | `{"status":"healthy", ... "database":"connected"}` con código 200 |
| http://localhost:8000/docs | Documentación Swagger de la API |
| http://localhost:5173 | Pantalla de inicio de sesión |

Apagar: `docker compose down` (conserva los datos). Para borrarlo todo, incluidos usuarios y esquema, `docker compose down -v`.

### Accesos

| Qué | URL |
|---|---|
| Aplicación web | http://localhost:5173 |
| API (Swagger) | http://localhost:8000/docs |
| Estado de la API | http://localhost/api/v1/health |

---

## Inicio de sesión

Los usuarios iniciales (solo desarrollo) los crea `monolito/backend/seed_users.py`; ahí están sus correos. Su contraseña es `DEMO_PASSWORD`. El sembrado no sobrescribe cuentas ya existentes. En producción, cambia todas las contraseñas iniciales y desactiva las cuentas técnicas de pruebas (`qa_admin`, `loadtest_user`).

El código OTP se lee igual que en el paso 5 mientras no configures SMTP. Para recibirlo por correo, completa en `.env` (ejemplo con Gmail y una «contraseña de aplicación» de 16 letras) y reinicia con `docker compose up -d auth-service api`:

```text
EMAIL_BACKEND=smtp
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=su_cuenta@gmail.com
SMTP_PASSWORD=<contraseña de aplicación>
SMTP_FROM_EMAIL=su_cuenta@gmail.com
SMTP_USE_TLS=True
```

Si el servidor de correo falla, el código sigue apareciendo en el log y no se bloquea el ingreso.

---

## Motor BETO (NER)

El servidor `pipeline` carga el modelo afinado de `monolito/pipeline/semantic/beto_local/`. Esa carpeta no se versiona (~420 MB):

- Si no existe, el sistema usa como respaldo `mrm8488/bert-spanish-cased-finetuned-ner` (Hugging Face).
- Para regenerar el modelo afinado con el corpus de `data/`, en el host, con un entorno que tenga `monolito/pipeline/requirements.txt` instalado. El contenedor `pipeline` no monta `scripts/` ni `data/`. Luego reinicia `pipeline` para que lo cargue.

```bash
python scripts/entrenar_beto_robusto.py
```

### ¿CPU o GPU?

BETO **no necesita GPU**. CPU y GPU dan resultados idénticos (F1 0,973 y los mismos índices de confianza sobre las 180 frases de `data/test_gold_real.jsonl`); solo cambia la velocidad:

| Medido (2026-11-01) | CPU, 8 hilos | GPU (RTX 5060 Laptop) |
|---|---|---|
| Lote de ingesta (`/infer-batch`) | 31,6 ms/oración | 8,0 ms/oración |
| Una oración suelta (`/infer`) | 101 ms | 57 ms |
| Lote de ~1 000 filas | ~30 s | ~8 s |
| Memoria | ~540 MB de RAM | ~1 GB de VRAM (estimado) |

**Recomendación**

- **Servidor de producción:** CPU (configuración por defecto). La ingesta trabaja por lotes, así que unos 30 s por cada 1 000 filas es aceptable, y no depende de tener una tarjeta NVIDIA.
- **Equipo de desarrollo o demo con GPU NVIDIA:** usar el override de GPU, unas 4 veces más rápido.

```bash
docker compose -f docker-compose.yml -f docker-compose.gpu.yml up -d pipeline
```

Para volver a CPU:

```bash
docker compose up -d pipeline
```

No exijas la GPU en `docker-compose.yml`: en una máquina sin NVIDIA el contenedor `pipeline` no arrancaría.

Variables de ajuste en el servicio `pipeline`:

| Variable | Por defecto | Efecto |
|---|---|---|
| `TORCH_NUM_THREADS` | 8 (compose) | Hilos de PyTorch. Sin límite, PyTorch usa todos los núcleos del host y cada pasada tarda ~1 s. |
| `BETO_INT8` | 0 | Cuantización int8 en CPU (~20 % más rápida). **Desaconsejada:** baja el F1 de 0,973 a 0,920. |

---

## Base de datos

Conexión desde herramientas externas (DBeaver, Power BI). Usuario y contraseña: los del `.env` (`DATABASE_URL`).

| Base | Host | Puerto |
|---|---|---|
| Data Warehouse `giragroup_db` | `localhost` | **5434** |
| Catálogos `giragroup_catalog_db` | `localhost` | **5433** |

Dentro de Docker los servicios se conectan por el nombre del contenedor y el puerto 5432, como indica `.env.example`.

**Vaciar los datos cargados** (hechos, staging, lotes y logs; conserva `users`, `dim_tiempo` y `cat_institucion`):

```bash
python scripts/reset_dw.py --confirm
```

### Instalación con semilla / Restauración rápida

Si cuentas con el respaldo pre-defensa (`backups/snapshot_pre_defensa.dump`, excluido de git por privacidad), puedes restaurar el Data Warehouse completo (490k+ hechos, 23 KPIs CMI y proyecciones Holt-Winters / OLS) en ~10 segundos sin esperar la ingesta completa. El script lee `POSTGRES_USER` y `POSTGRES_DB` desde `.env`:

```powershell
.\restaurar_semilla.bat
```

O directamente en PowerShell:

```powershell
.\scripts\restaurar_semilla.ps1
```

**Borrar todo**, incluidos usuarios y esquema (se recrean al volver a levantar):

```bash
docker compose down -v
```

---

## Pruebas

```bash
python -m pytest tests -q
```

Puertas de salida a producción. Las de `-m readiness_live` necesitan la pila en marcha y variables `READINESS_*`; ver la cabecera del archivo:

```bash
python -m pytest tests/readiness -q
```

Pruebas de carga (Locust; instrucciones en el propio archivo):

```bash
locust -f tests/sprint6/locust_readiness.py --host http://localhost
```

---

## Comandos frecuentes

| Acción | Comando |
|---|---|
| Ver estado | `docker compose ps` |
| Logs de un servicio | `docker compose logs -f api` |
| Reiniciar todo | `docker compose restart` |
| Aplicar cambios de Dockerfile o dependencias | `docker compose up -d --build` |
| Apagar (conserva datos) | `docker compose down` |

---

## Si algo falla

| Problema | Causa probable | Qué hacer |
|---|---|---|
| Docker Desktop no inicia o pide WSL | WSL2 sin instalar o virtualización apagada | `wsl --install`, reinicia y activa VT-x/AMD-V en la BIOS |
| `port is already allocated` al iniciar | Otro programa usa el 80, 5173 u 8000 | `netstat -ano \| findstr :80` para ver el proceso; detenlo (IIS, XAMPP) y repite `docker compose up -d` |
| `Defina POSTGRES_PASSWORD en el entorno privado` | Falta `.env` o `POSTGRES_PASSWORD` está vacío | Crea `.env` (paso 3) y define `POSTGRES_PASSWORD` |
| El contenedor `giragroup_api` se reinicia | `.env` con contraseña distinta en `DATABASE_URL` | `docker logs giragroup_api`, corrige `.env` y `docker compose up -d` |
| `Read-only file system: '/data/landing'` | Clon antiguo sin la carpeta `data/landing` o con el montaje en solo lectura | Actualiza el repositorio: `data/landing/.gitkeep` y su montaje en escritura ya vienen en `docker-compose.yml` |
| Login o llamadas dan 404 en `:5173` (en `localhost` sí funcionan) | Vite perdió el proxy hacia el gateway | `docker restart giragroup_web` |
| «Credenciales inválidas» con `DEMO_PASSWORD` | `DEMO_PASSWORD` cambió después de crear las cuentas | Borra los datos (`docker compose down -v`) y vuelve a levantar, o cambia la contraseña desde Administración |
| No llega el código OTP | `SMTP_HOST` vacío (es lo esperado) | `docker logs --tail 20 giragroup_auth_svc` y copia el código |
| Aparece «Sin conexión» en la esquina | Las notificaciones en tiempo real no pasan por Vite (`:5173`) | Es normal en `:5173`; por `http://localhost` el gateway las reenvía |
| La subida de un archivo responde «Selecciona la escala de notas» | El archivo trae notas y falta elegir la escala | Elige sobre 100, 10 o 20 al subirlo |
| La construcción falla al descargar paquetes | Sin internet, red lenta, proxy o antivirus | Repite `docker compose up -d --build` |
| `pipeline` se cierra o falla por memoria | Docker con poca RAM | Sube la memoria en Docker Desktop → *Settings → Resources* a 6–8 GB |
| La lectura con BETO es lenta (~1 s por oración) | `TORCH_NUM_THREADS` sin definir en `pipeline` | Revisa el servicio `pipeline` en `docker-compose.yml`; con GPU NVIDIA usa el override de GPU |
| `pipeline` tarda o baja un modelo al primer uso | No existe `monolito/pipeline/semantic/beto_local/` (~420 MB, no versionado) y se usa el modelo público de Hugging Face | Necesita internet la primera vez; para el modelo afinado, ver «Motor BETO» |
| `pipeline` no arranca con el override de GPU | Falta soporte de GPU de Docker o drivers NVIDIA | Vuelve a CPU: `docker compose up -d pipeline` |

Estado y registros de cualquier servicio: `docker compose ps`, `docker compose logs -f api`, `docker compose logs -f pipeline`.

**Desinstalar** (borra contenedores, volúmenes con los datos e imágenes del sistema):

```bash
docker compose down -v --rmi local
```

---

## Estructura: arquitectura mixta

El sistema combina un **monolito modular** (la API de datos y el pipeline con BETO comparten código y modelos) con **microservicios** independientes, detrás de un gateway Nginx.

```text
                 web (React, :5173)
                        │
                 gateway (Nginx, :80)
        ┌───────────────┼─────────────────────────┐
  monolito                            microservicios
  ├─ api       (FastAPI, :8000)       ├─ auth-service          (inicio de sesión, OTP)
  └─ pipeline  (BETO, :8006)          ├─ notifications-service (avisos)
        │                             └─ audit-service         (bitácora)
  db (DW PostgreSQL) · catalog_db (catálogos)
```

```text
monolito/
  backend/        API FastAPI (routers, services, models, schemas) y migraciones en backend/scripts/
  pipeline/       Ingesta, normalización, BETO (semantic/) y analítica (analytics/)
    semantic/referencia_beto_v2/   Ficha y métricas medidas de beto-v2
microservicios/
  auth-service/  notifications-service/  audit-service/
  shared/         Middleware de autenticación común a los microservicios
frontend/         SPA React + Vite (PWA)
gateway/          Configuración de Nginx
db/               Esquemas SQL, migraciones y semillas de las bases
infrastructure/   Dockerfiles de los 9 servicios
config/           Mapeo de fuentes (sinónimos de columnas) y reglas de relaciones
scripts/          Entrenamiento de BETO, semilla de beto-v2, anonimización, reset del DW y restauración de la semilla
tests/            Pruebas del sistema por sprint, readiness y carga (tests/rutas.py resuelve las carpetas)
data/             Corpus de BETO anonimizado (train/dev, gold_510, test.conll) y lotes de ingesta (landing/, no versionado)
uploads/          Libros fuente (data/) y archivos de prueba (test/)
```

Dentro de los contenedores las rutas no cambian: la API vive en `/app` y el pipeline en `/app/pipeline` con `/app/backend`. En el equipo, el código detecta que está en `monolito/` y toma la raíz del proyecto un nivel más arriba.
