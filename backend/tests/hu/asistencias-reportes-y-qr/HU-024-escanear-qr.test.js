import { randomUUID } from 'node:crypto';
import 'dotenv/config';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const databaseHost = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL).hostname : '';
const localDatabase = ['localhost', '127.0.0.1', '[::1]'].includes(databaseHost);

// Usa el SQL y las rutas reales. La autenticación es simulada y las filas se revierten.
describe('HU-024 - Consultar reservas del QR (API y PostgreSQL local)', () => {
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

  it.each([
    ['CP.01', 'Fitness vigente', 'basicas', '2026-12-15'],
    ['CP.02', 'Fitness vencida', 'basicas', '2026-11-28'],
    ['CP.03', 'Solo máquinas', 'ninguna', '2026-12-15'],
  ])('%s - Consulta una membresía %s con reserva', async (_id, name, access, endDate) => {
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
    if (name === 'Fitness vencida') expect(result.body.membership).toBeNull();
    else expect(result.body.membership).toMatchObject({ nivel_clases: access, end_date: endDate, status: 'ACTIVE' });
  });

  it('CP.04 - Filtra las reservas por entrenador, fecha y estado y las ordena', async () => {
    await addReservation('Movilidad', { time: '19:00' });
    await addReservation('Yoga');
    await addReservation('Pilates', { trainer: 'ana', time: '17:00' });
    await addReservation('Acondicionamiento', { state: 'inactiva' });
    await addReservation('Yoga mañana', { date: '2026-11-30' });
    const result = await lookup().expect(200);
    expect(result.body.today_enrolled_classes.map(row => row.nombre_clase)).toEqual(['Yoga', 'Movilidad']);
  });

  it('CP.05 - Devuelve una lista vacía cuando la única reserva es con otro entrenador', async () => {
    await addReservation('Pilates', { trainer: 'ana' });
    const result = await lookup().expect(200);
    expect(result.body.today_enrolled_classes).toEqual([]);
  });

  it('CP.06 - Usa el día de Lima cuando en UTC ya es el día siguiente', async () => {
    frozenTime = '2026-11-30T04:30:00Z';
    await addReservation('Yoga hoy');
    await addReservation('Yoga mañana', { date: '2026-11-30' });
    const result = await lookup().expect(200);
    expect(result.body.today_enrolled_classes.map(row => row.fecha_sesion)).toEqual(['2026-11-29']);
  });

  it.each(['prueba-gymstark', 'HU24-eliminado'])('CP.07 - Rechaza un QR sin cliente asociado (%s)', async id => {
    await lookup('carlos', id).expect(404);
  });

  it.each(['juan', 'gerente', 'recepcion'])('CP.08 - Protege la consulta de %s', async role => {
    await lookup(role).expect(403);
  });

  it('CP.09 - Protege la consulta cuando no hay sesión', async () => {
    await lookup(null).expect(401);
  });

  it('CP.13 - Conserva las reservas y los ingresos tras la consulta', async () => {
    await addReservation('Yoga');
    const readRows = async () => {
      const visits = await db.query('SELECT * FROM attendances WHERE user_id = $1', [users.juan.id]);
      const reservations = await db.query('SELECT * FROM class_enrollments WHERE client_id = $1', [users.juan.id]);
      return { visits: visits.rows, reservations: reservations.rows };
    };
    const before = await readRows();
    await lookup().expect(200);
    expect(await readRows()).toEqual(before);
  });

  it('CP.14 - Devuelve la misma ficha por documento y por QR', async () => {
    await addReservation('Yoga');
    const result = await lookup().expect(200);
    const byDocument = await request(app).get('/api/users/trainer-lookup/by-document')
      .query({ tipo_documento: 'dni', numero_documento: users.juan.id })
      .set('Authorization', 'Bearer carlos').expect(200);
    expect(byDocument.body).toEqual(result.body);
  });
});
