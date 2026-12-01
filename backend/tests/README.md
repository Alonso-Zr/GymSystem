# Pruebas Automatizadas (Backend)

Suite de pruebas de integración y E2E por Historia de Usuario (HU) para **GymSystem**, implementada con **Vitest** y **Supertest** (y **Playwright + Vite** para las pruebas opcionales de navegador en QR).

## Requisitos previos

- Tener accesible la base de datos de desarrollo (Supabase local con Docker o instancia de pruebas) con el esquema inicializado y el Manager inicial:
  ```bash
  npm run db:init
  npm run db:seed
  ```
- No es necesario ejecutar `npm run db:demo`; las suites crean y limpian sus propios datos temporales mediante `tests/helpers.js`.

## Cómo ejecutar las pruebas

Desde la carpeta `backend`:

```bash
# Ejecutar toda la suite (API / integración)
npm test

# Modo observador
npm run test:watch

# Ejecutar una HU específica
npx vitest run tests/hu/autenticacion-y-perfil/HU-001-registro-cliente.test.js
```

### Pruebas opcionales de navegador (QR con Playwright + Vite)

Las pruebas de interfaz en Chromium para `HU-022` y la parte de navegador de `HU-024` se omiten por defecto en `npm test`. Para ejecutarlas en PowerShell:

```powershell
$env:RUN_HU022_BROWSER="1"; $env:RUN_HU024_BROWSER="1"; npm test
```

## Estructura de la suite

- `tests/helpers.js`: utilidades compartidas (`api`, autenticación de Manager/clientes/staff, `ensurePlan`, `createClass`, `newTracker`, `cleanup`, `closeDb`).
- `tests/hu/autenticacion-y-perfil/`: `HU-001`, `HU-002`, `HU-003`, `HU-004`, `HU-025`.
- `tests/hu/administracion-y-configuracion/`: `HU-005`, `HU-006`, `HU-007`, `HU-013`.
- `tests/hu/planes-membresias-y-facturacion/`: `HU-008`, `HU-009`, `HU-010`, `HU-011`, `HU-012`.
- `tests/hu/acceso-biometria-y-reclamos/`: `HU-014`, `HU-015`, `HU-016`, `HU-026`, `HU-027`.
- `tests/hu/clases-grupales/`: `HU-019`, `HU-020`, `HU-021`, `HU-023`.
- `tests/hu/asistencias-reportes-y-qr/`: `HU-017`, `HU-018`, `HU-022`, `HU-024`.
