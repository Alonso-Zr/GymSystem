import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import 'dotenv/config';
import { chromium } from 'playwright';
import QRCode from 'qrcode';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const databaseHost = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL).hostname : '';
const localDatabase = ['localhost', '127.0.0.1', '[::1]'].includes(databaseHost);

// Usa el SQL y las rutas reales. La autenticación es simulada y las filas se revierten.
const scannerPath = '/escaner-qr';
const trainer = { id: 'USR-carlos', role: 'TRAINER', first_name: 'Carlos', last_name: 'Ruiz' };
const client = {
  id: 'USR-juan', first_name: 'Juan', last_name: 'Pérez',
  tipo_documento: 'dni', numero_documento: '40112233',
};
const yoga = {
  id: 'CLS-yoga', nombre_clase: 'Yoga', sala: 'Sala 1',
  hora_inicio: '18:00:00', hora_fin: '18:45:00',
};
const mobility = {
  id: 'CLS-movilidad', nombre_clase: 'Movilidad', sala: 'Sala 2',
  hora_inicio: '19:00:00', hora_fin: '19:45:00',
};
const membership = { plan_name: 'Plan Fitness', status: 'ACTIVE', end_date: '2026-12-15', nivel_clases: 'basicas' };
const summary = { client, membership, today_enrolled_classes: [yoga] };
const validCode = 'GYMSTARK_CLIENT:USR-juan';
const activate = 'Activar cámara';
const pause = 'Pausar cámara';

// El navegador decodifica un QR real desde un vídeo controlado por la prueba.
// Las respuestas de la API son simuladas para aislar la interacción de la cámara.
describe('HU-024 - Escanear QR de verificación en clase', () => {
  let app;
  let pool;
  let supabase;
  let db;
  let users;
  let frozenTime;

  beforeAll(async () => {
    if (!localDatabase) throw new Error('HU-024 requiere PostgreSQL local.');
    ({ default: app } = await import('../../../src/app.js'));
    ({ pool } = await import('../../../src/db/index.js'));
    ({ supabase } = await import('../../../src/lib/supabaseClient.js'));
  });

  beforeEach(async () => {
    const roles = { carlos: 'TRAINER', ana: 'TRAINER', juan: 'CLIENT', gerente: 'MANAGER', recepcion: 'RECEPTIONIST' };
    users = Object.fromEntries(Object.keys(roles).map(name => [
      name, { id: `HU24-${randomUUID().slice(0, 16)}`, authId: randomUUID() },
    ]));
    frozenTime = '2026-11-29T17:50:00-05:00';
    db = await pool.connect();
    await db.query('BEGIN');
    await db.query("SET LOCAL TIME ZONE 'UTC'");
    for (const [name, role] of Object.entries(roles)) {
      const { id, authId } = users[name];
      await db.query('INSERT INTO auth.users (id, email) VALUES ($1, $2)', [authId, `${id}@example.test`]);
      await db.query(
        `INSERT INTO users (id, supabase_user_id, email, first_name, last_name, numero_documento, role)
         VALUES ($1, $2, $3, $4, 'Prueba', $1, $5)`,
        [id, authId, `${id}@example.test`, name, role],
      );
    }
    vi.spyOn(supabase.auth, 'getUser').mockImplementation(async token => ({
      data: { user: users[token] ? { id: users[token].authId } : null }, error: null,
    }));
    // Sustituye solo el reloj; PostgreSQL sigue evaluando la zona horaria y los filtros.
    vi.spyOn(pool, 'query').mockImplementation((sql, params = []) => {
      if (!/\bnow\(\)/i.test(sql)) return db.query(sql, params);
      return db.query(sql.replace(/\bnow\(\)/gi, `$${params.length + 1}::timestamptz`), [...params, frozenTime]);
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    if (!db) return;
    try {
      await db.query('ROLLBACK');
    } finally {
      db.release();
      db = null;
    }
  });

  afterAll(async () => {
    await pool?.end();
  });

  const lookup = (token = 'carlos', clientName = 'juan') => {
    const id = users[clientName]?.id ?? clientName;
    const call = request(app).get(`/api/users/${id}/trainer-lookup`);
    return token ? call.set('Authorization', `Bearer ${token}`) : call;
  };

  async function addReservation(name, { trainer = 'carlos', date = '2026-11-29', time = '18:00', state = 'activa' } = {}) {
    const id = `HU24-${randomUUID().slice(0, 16)}`;
    await db.query(
      `INSERT INTO classes (id, nombre_clase, sala, entrenador_id, dia_semana, hora_inicio, hora_fin, cupo_maximo, estado)
       VALUES ($1, $2, 'Sala 1', $3, EXTRACT(DOW FROM $4::date), $5::time, $5::time + interval '45 minutes', 12, $6)`,
      [id, name, users[trainer].id, date, time, state],
    );
    await db.query(
      'INSERT INTO class_enrollments (id, class_id, client_id, fecha_sesion) VALUES ($1, $1, $2, $3)',
      [id, users.juan.id, date],
    );
  }

  async function verifyMembership(access, endDate) {
    const id = users.juan.id;
    await db.query(
      'INSERT INTO plans (id, name, price, duration_days, nivel_clases) VALUES ($1, $2, 60, 30, $3)',
      [id, `Plan de prueba ${id}`, access],
    );
    await db.query(
      "INSERT INTO memberships (id, user_id, plan_id, start_date, end_date, status) VALUES ($1, $1, $1, '2026-11-01', $2, 'ACTIVE')",
      [id, endDate],
    );
    await addReservation('Yoga');
    const result = await lookup().expect(200);
    expect(result.body.client.id).toBe(id);
    expect(result.body.today_enrolled_classes.map(row => row.nombre_clase)).toEqual(['Yoga']);
    if (endDate === '2026-11-28') expect(result.body.membership).toBeNull();
    else expect(result.body.membership).toMatchObject({ nivel_clases: access, end_date: endDate, status: 'ACTIVE' });
  }

  async function verifyReservationFilter() {
    await addReservation('Movilidad', { time: '19:00' });
    await addReservation('Yoga');
    await addReservation('Pilates', { trainer: 'ana', time: '17:00' });
    await addReservation('Acondicionamiento', { state: 'inactiva' });
    await addReservation('Yoga mañana', { date: '2026-11-30' });
    const result = await lookup().expect(200);
    expect(result.body.today_enrolled_classes.map(row => row.nombre_clase)).toEqual(['Yoga', 'Movilidad']);
  }

  async function verifyOtherTrainer() {
    await addReservation('Pilates', { trainer: 'ana' });
    const result = await lookup().expect(200);
    expect(result.body.today_enrolled_classes).toEqual([]);
  }

  it('CP.06 - Usa el día de Lima cuando en UTC ya es el día siguiente', async () => {
    frozenTime = '2026-11-30T04:30:00Z';
    await addReservation('Yoga hoy');
    await addReservation('Yoga mañana', { date: '2026-11-30' });
    const result = await lookup().expect(200);
    expect(result.body.today_enrolled_classes.map(row => row.fecha_sesion)).toEqual(['2026-11-29']);
  });

  async function verifyUnknownClient() {
    for (const id of ['prueba-gymstark', 'HU24-eliminado']) {
      await lookup('carlos', id).expect(404);
    }
  }

  async function verifyApiRoles() {
    for (const role of ['juan', 'gerente', 'recepcion']) {
      await lookup(role).expect(403);
    }
  }

  async function verifyApiSession() {
    await lookup(null).expect(401);
  }

  async function verifyNoAttendanceChange() {
    await addReservation('Yoga');
    const readRows = async () => {
      const visits = await db.query('SELECT * FROM attendances WHERE user_id = $1', [users.juan.id]);
      const reservations = await db.query('SELECT * FROM class_enrollments WHERE client_id = $1', [users.juan.id]);
      return { visits: visits.rows, reservations: reservations.rows };
    };
    const before = await readRows();
    await lookup().expect(200);
    expect(await readRows()).toEqual(before);
  }

  async function verifyDocumentLookup() {
    await addReservation('Yoga');
    const result = await lookup().expect(200);
    const byDocument = await request(app).get('/api/users/trainer-lookup/by-document')
      .query({ tipo_documento: 'dni', numero_documento: users.juan.id })
      .set('Authorization', 'Bearer carlos').expect(200);
    expect(byDocument.body).toEqual(result.body);
  }

  let browser;
  let server;
  let origin;
  let context;
  let page;
  let account;
  let lookupResult;
  let requests;

  beforeAll(async () => {
    const frontend = new URL('../../../../frontend/', import.meta.url);
    const requireFrontend = createRequire(new URL('package.json', frontend));
    const { createServer } = await import(pathToFileURL(requireFrontend.resolve('vite')).href);
    const previousApiUrl = process.env.VITE_API_URL;
    try {
      process.env.VITE_API_URL = '/api';
      server = await createServer({
        root: fileURLToPath(frontend), server: { host: '127.0.0.1', port: 0, hmr: false },
      });
      await server.listen();
      origin = `http://127.0.0.1:${server.httpServer.address().port}`;
      const channel = process.env.HU024_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined);
      browser = await chromium.launch(channel ? { channel } : {});
    } finally {
      if (previousApiUrl === undefined) delete process.env.VITE_API_URL;
      else process.env.VITE_API_URL = previousApiUrl;
    }
  }, 45_000);

  afterAll(async () => {
    try {
      await browser?.close();
    } finally {
      await server?.close();
    }
  });

  beforeEach(async () => {
    account = trainer;
    lookupResult = summary;
    requests = [];
    context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await context.route(origin + '/api/**', async route => {
      const request = route.request();
      const { pathname, searchParams } = new URL(request.url());
      requests.push({ pathname, method: request.method() });
      if (pathname === '/api/auth/me') return route.fulfill({ json: { user: account } });
      if (pathname.endsWith('/trainer-lookup')) {
        if (pathname === '/api/users/USR-juan/trainer-lookup') return route.fulfill({ json: lookupResult });
        return route.fulfill({ status: 404, json: { error: 'Cliente no encontrado' } });
      }
      if (pathname === '/api/users/trainer-lookup/by-document') {
        if (searchParams.get('tipo_documento') === 'dni' && searchParams.get('numero_documento') === client.numero_documento) {
          return route.fulfill({ json: lookupResult });
        }
        return route.fulfill({ status: 404, json: { error: 'Cliente no encontrado' } });
      }
      return route.fulfill({ json: { classes: [], memberships: [], attendances: [] } });
    });
    page = await context.newPage();
  });

  afterEach(async () => {
    await context?.close();
  });

  async function resetScannerPage() {
    await page.close();
    await context.clearCookies();
    page = await context.newPage();
  }

  async function openScanner({ role = 'TRAINER', denied = false } = {}) {
    if (role) {
      account = { ...trainer, role };
      await context.addCookies([{ name: 'token', value: 'hu024-token', url: origin }]);
    }
    await page.addInitScript(denyCamera => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 480;
      const drawing = canvas.getContext('2d');
      let qrImage;
      window.hu024Camera = { tracks: [], requests: 0 };
      window.hu024ShowQr = async source => {
        if (!source) {
          qrImage = null;
          return;
        }
        const image = new Image();
        image.src = source;
        await image.decode();
        qrImage = image;
      };
      // Mantiene el vídeo activo hasta que la aplicación detiene la pista.
      setInterval(() => {
        drawing.fillStyle = 'white';
        drawing.fillRect(0, 0, 480, 480);
        if (qrImage) drawing.drawImage(qrImage, 160, 160, 160, 160);
      }, 50);
      navigator.mediaDevices.getUserMedia = async () => {
        window.hu024Camera.requests += 1;
        if (denyCamera) throw new DOMException('Permiso denegado', 'NotAllowedError');
        const stream = canvas.captureStream(15);
        window.hu024Camera.tracks.push(...stream.getVideoTracks());
        return stream;
      };
    }, denied);
    await page.goto(origin + scannerPath);
  }

  async function presentQr(value = validCode) {
    await page.getByRole('button', { name: pause }).waitFor();
    const source = await QRCode.toDataURL(value, { width: 160, margin: 4 });
    await page.evaluate(image => window.hu024ShowQr(image), source);
  }

  const cameraStates = () => page.evaluate(() => window.hu024Camera.tracks.map(track => track.readyState));
  const liveTracks = async () => (await cameraStates()).filter(state => state === 'live').length;
  const visible = (value) => page.getByText(value, { exact: true }).waitFor();
  const lookupRequests = () => requests.filter(({ pathname }) => pathname.includes('trainer-lookup'));

  it('CP.01 - Muestra la ficha, la membresía vigente y la reserva de hoy', async () => {
    await verifyMembership('basicas', '2026-12-15');
    await openScanner();
    await presentQr();
    for (const value of ['Juan Pérez', 'DNI: 40112233', 'Plan Fitness', '15/12/2026',
      'Acceso solo a Clases Fitness', 'Yoga', '18:00 - 18:45', 'Sala 1']) {
      await visible(value);
    }
  });

  it('CP.02 - Membresía vencida con reserva', async () => {
    await verifyMembership('basicas', '2026-11-28');
    const plan = null;
    const label = 'Sin membresía activa';
    lookupResult = { ...summary, membership: plan };
    await openScanner();
    await presentQr();
    await visible(label);
    await visible('Yoga');
  });

  it('CP.03 - Plan sin acceso a clases', async () => {
    await verifyMembership('ninguna', '2026-12-15');
    const plan = { ...membership, nivel_clases: 'ninguna' };
    const label = 'Solo máquinas (Sin acceso a clases)';
    lookupResult = { ...summary, membership: plan };
    await openScanner();
    await presentQr();
    await visible(label);
    await visible('Yoga');
  });

  it('CP.04 - Muestra varias reservas en una sola lectura', async () => {
    await verifyReservationFilter();
    lookupResult = { ...summary, today_enrolled_classes: [yoga, mobility] };
    await openScanner();
    await presentQr();
    await visible('Movilidad');
    const cards = page.getByText(/^(Yoga|Movilidad)$/);
    expect(await cards.allTextContents()).toEqual(['Yoga', 'Movilidad']);
    expect(lookupRequests()).toHaveLength(1);
  });

  it('CP.05 - Informa que no hay reservas para hoy con el entrenador', async () => {
    await verifyOtherTrainer();
    lookupResult = { ...summary, today_enrolled_classes: [] };
    await openScanner();
    await presentQr();
    await visible('Sin reservas en tus clases programadas para hoy.');
  });

  it('CP.07 - Rechaza QR no reconocidos y permite reintentar', async () => {
    await verifyUnknownClient();
    for (const invalidCode of ['prueba-gymstark', 'GYMSTARK_CLIENT:USR-eliminado']) {
      await resetScannerPage();
      await openScanner();
      await presentQr(invalidCode);
      await visible('Cliente no encontrado');
      await page.evaluate(() => window.hu024ShowQr(null));
      await page.getByRole('button', { name: activate }).click();
      await presentQr();
      await visible('Juan Pérez');
    }
  }, 45_000);

  it('CP.08 - Restringe el escáner a los roles no autorizados', async () => {
    await verifyApiRoles();
    for (const role of ['CLIENT', 'RECEPTIONIST', 'MANAGER']) {
      await resetScannerPage();
      await openScanner({ role });
      await page.getByRole('heading', { name: 'Acceso restringido' }).waitFor();
      expect(await page.evaluate(() => window.hu024Camera.requests)).toBe(0);
    }
  }, 45_000);

  it('CP.09 - Envía al visitante a iniciar sesión', async () => {
    await verifyApiSession();
    await openScanner({ role: null });
    await page.waitForURL(origin + '/login');
    expect(await page.evaluate(() => window.hu024Camera.requests)).toBe(0);
  });

  it('CP.10 - Libera la pista al pausar y vuelve a leer al activar', async () => {
    await openScanner();
    await page.getByRole('button', { name: pause }).waitFor();
    expect(await liveTracks()).toBeGreaterThan(0);
    await page.getByRole('button', { name: pause }).click();
    await expect.poll(liveTracks).toBe(0);
    expect(lookupRequests()).toHaveLength(0);
    await page.getByRole('button', { name: activate }).click();
    await presentQr();
    await visible('Juan Pérez');
  });

  it('CP.11 - Libera la cámara al cambiar de menú o cerrar sesión', async () => {
    for (const action of ['Inicio', 'Cerrar sesión']) {
      await resetScannerPage();
      await openScanner();
      await page.getByRole('button', { name: pause }).waitFor();
      expect(await liveTracks()).toBeGreaterThan(0);
      const option = action === 'Inicio'
        ? page.getByRole('link', { name: action, exact: true })
        : page.getByRole('button', { name: action, exact: true });
      await option.click();
      await page.waitForURL(origin + (action === 'Inicio' ? '/inicio' : '/login'));
      await expect.poll(liveTracks).toBe(0);
    }
  }, 45_000);

  it('CP.12 - Informa que la cámara está bloqueada y ofrece la búsqueda', async () => {
    await openScanner({ denied: true });
    await visible('No se pudo acceder a la cámara. Puedes buscar al cliente por su número de identidad.');
    await page.getByRole('button', { name: 'Buscar' }).waitFor();
    expect(await cameraStates()).toEqual([]);
  });

  it('CP.13 - Solo envía una consulta al leer el QR', async () => {
    await verifyNoAttendanceChange();
    await openScanner();
    await presentQr();
    await visible('Juan Pérez');
    expect(lookupRequests()).toEqual([{ pathname: '/api/users/USR-juan/trainer-lookup', method: 'GET' }]);
    expect(requests.every(({ method }) => method === 'GET')).toBe(true);
  });

  it('CP.14 - Muestra la ficha al buscar por documento con cámara bloqueada', async () => {
    await verifyDocumentLookup();
    await openScanner({ denied: true });
    await page.getByLabel('Tipo de documento').selectOption('dni');
    await page.getByPlaceholder('Número de identidad').fill('40112233');
    await page.getByRole('button', { name: 'Buscar' }).click();
    for (const value of ['Juan Pérez', 'DNI: 40112233', 'Plan Fitness', '15/12/2026', 'Yoga']) {
      await visible(value);
    }
    expect(lookupRequests()).toEqual([{ pathname: '/api/users/trainer-lookup/by-document', method: 'GET' }]);
  });
});
