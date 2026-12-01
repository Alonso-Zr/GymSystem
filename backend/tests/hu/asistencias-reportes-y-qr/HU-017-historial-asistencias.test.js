import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { pool } from '../../../src/db/index.js';
import { newId } from '../../../src/lib/id.js';
import { api, closeDb, createTestClientUser, deleteTestUser, getManagerAuth } from '../../helpers.js';

const historyPath = '/api/access/my-history';
const pageSize = 25;

describe('HU-017 - Consultar historial de asistencias', () => {
  const clients = [];
  let ana;
  let pedro;
  let manager;
  let planId;
  let ready = false;

  const readHistory = (client = ana, page = 1) =>
    api.get(historyPath).query({ page, limit: pageSize }).set(client.headers);

  async function addVisit({ client = ana, at, method = 'acceso_manual', membershipId = null, operatorId = null }) {
    const id = newId('ATT');
    await pool.query(
      `INSERT INTO attendances (id, user_id, created_at, entry_method, membership_id, registered_by)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, client.user.id, at, method, membershipId, operatorId],
    );
    return id;
  }

  async function addCurrentMonthVisits(count) {
    const { rows } = await pool.query(
      `INSERT INTO attendances (id, user_id, entry_method, created_at)
       SELECT $1 || '-' || n, $2, 'acceso_manual',
              (date_trunc('month', now() AT TIME ZONE 'America/Lima') AT TIME ZONE 'America/Lima')
              + n * interval '1 millisecond'
       FROM generate_series(0, $3::int - 1) AS n
       RETURNING id`,
      [newId('ATT'), ana.user.id, count],
    );
    return rows.map(({ id }) => id);
  }

  beforeAll(async () => {
    for (const key of ['DATABASE_URL', 'SUPABASE_URL']) {
      const host = new URL(process.env[key]).hostname;
      if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) {
        throw new Error('HU-017 requiere PostgreSQL y Supabase Auth locales.');
      }
    }
    manager = await getManagerAuth();
    ana = await createTestClientUser();
    clients.push(ana);
    pedro = await createTestClientUser();
    clients.push(pedro);
    planId = newId('PLN');
    await pool.query(
      'INSERT INTO plans (id, name, price, duration_days) VALUES ($1, $2, 60, 30)',
      [planId, `Mensual HU-017 ${planId}`],
    );
    ready = true;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    if (!ready) return;
    await pool.query('DELETE FROM attendances WHERE user_id = ANY($1::varchar[])', [
      clients.map(({ user }) => user.id),
    ]);
    await pool.query('DELETE FROM memberships WHERE user_id = $1 AND plan_id = $2', [ana.user.id, planId]);
  });

  afterAll(async () => {
    try {
      for (const { user } of clients) await deleteTestUser(user.id);
      if (planId) await pool.query('DELETE FROM plans WHERE id = $1', [planId]);
    } finally {
      await closeDb();
    }
  });

  it('CP.01 - Devuelve el historial propio de más reciente a más antiguo', async () => {
    const older = await addVisit({ at: '2026-11-03T08:00:00-05:00' });
    const newer = await addVisit({ at: '2026-11-10T18:00:00-05:00' });
    await addVisit({ client: pedro, at: '2026-11-11T07:00:00-05:00' });

    const res = await readHistory();
    expect(res.status).toBe(200);
    expect(res.body.attendances.map(({ id }) => id)).toEqual([newer, older]);
    expect(res.body.summary.totalVisits).toBe(2);
  });

  it('CP.02 - Rechaza la consulta sin sesión', async () => {
    const res = await api.get(historyPath);
    expect(res.status).toBe(401);
    expect(res.body).not.toHaveProperty('attendances');
    expect(res.body).not.toHaveProperty('summary');
  });

  it('CP.03 - Recorre 101 visitas en bloques de 25 y conserva el resumen', async () => {
    const ids = await addCurrentMonthVisits(101);
    const pages = [];
    for (let page = 1; page <= 5; page += 1) {
      const res = await readHistory(ana, page);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        page,
        limit: pageSize,
        summary: { totalVisits: 101, visitsThisMonth: 101 },
      });
      expect(res.body.attendances).toHaveLength(page === 5 ? 1 : pageSize);
      pages.push(res.body);
    }
    expect(pages.flatMap(({ attendances }) => attendances.map(({ id }) => id)))
      .toEqual([...ids].reverse());
    const lastVisitAt = pages[0].attendances[0].created_at;
    for (const { summary } of pages) expect(summary.lastVisitAt).toBe(lastVisitAt);
    const previous = await readHistory(ana, 4);
    expect(previous.status).toBe(200);
    expect(previous.body).toEqual(pages[3]);
  });

  it('CP.04 - Cuenta las visitas según el inicio de mes en Lima', async () => {
    // Ambas visitas caen en el mismo mes en UTC, pero en meses distintos en Lima.
    const { rows: [boundary] } = await pool.query(
      `WITH month AS (
         SELECT date_trunc('month', now() AT TIME ZONE 'America/Lima') AS starts_at
       )
       SELECT (starts_at - interval '30 minutes') AT TIME ZONE 'America/Lima' AS before,
              (starts_at + interval '5 minutes') AT TIME ZONE 'America/Lima' AS after
       FROM month`,
    );
    const before = await addVisit({ at: boundary.before });
    const after = await addVisit({ at: boundary.after });

    const res = await readHistory();
    expect(res.status).toBe(200);
    expect(res.body.attendances.map(({ id }) => id)).toEqual([after, before]);
    expect(res.body.summary).toEqual({
      totalVisits: 2, visitsThisMonth: 1, lastVisitAt: boundary.after.toISOString(),
    });
  });

  it('CP.05 - Devuelve historial vacío y resumen en cero', async () => {
    const res = await readHistory();
    expect(res.status).toBe(200);
    expect(res.body.attendances).toEqual([]);
    expect(res.body.summary).toEqual({ totalVisits: 0, visitsThisMonth: 0, lastVisitAt: null });
  });

  it('CP.06 - Mantiene disponible la visita de una membresía vencida', async () => {
    const membershipId = newId('MEM');
    await pool.query(
      `INSERT INTO memberships (id, user_id, plan_id, start_date, end_date, status)
       VALUES ($1, $2, $3, '2020-10-12', '2020-11-10', 'EXPIRED')`,
      [membershipId, ana.user.id, planId],
    );
    const id = await addVisit({ membershipId, at: '2020-11-03T08:00:00-05:00' });
    const res = await readHistory();
    expect(res.status).toBe(200);
    expect(res.body.attendances).toEqual([
      expect.objectContaining({ id, membership_id: membershipId, plan_name: `Mensual HU-017 ${planId}` }),
    ]);
  });

  it('CP.07 - Devuelve el plan, el operador y el método de cada visita', async () => {
    const membershipId = newId('MEM');
    await pool.query(
      `INSERT INTO memberships (id, user_id, plan_id, start_date, end_date, status)
       VALUES ($1, $2, $3, '2020-10-12', '2020-11-10', 'EXPIRED')`,
      [membershipId, ana.user.id, planId],
    );
    const manual = await addVisit({
      membershipId, operatorId: manager.user.id, at: '2020-11-03T08:00:00-05:00',
    });
    const facial = await addVisit({
      membershipId, operatorId: manager.user.id, method: 'facial', at: '2020-11-03T18:00:00-05:00',
    });
    const res = await readHistory();
    expect(res.status).toBe(200);
    const shared = { plan_name: `Mensual HU-017 ${planId}`, registered_by_name: manager.user.first_name };
    expect(res.body.attendances).toEqual([
      expect.objectContaining({ ...shared, id: facial, entry_method: 'facial', created_at: '2020-11-03T23:00:00.000Z' }),
      expect.objectContaining({ ...shared, id: manual, entry_method: 'acceso_manual', created_at: '2020-11-03T13:00:00.000Z' }),
    ]);
  });

  it('CP.08 - Devuelve exactamente 25 filas en una sola página', async () => {
    await addCurrentMonthVisits(25);
    const first = await readHistory();
    const second = await readHistory(ana, 2);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(first.body.attendances).toHaveLength(25);
    expect(first.body.summary.totalVisits).toBe(25);
    expect(second.body.attendances).toEqual([]);
  });

  it('CP.09 - Una nueva consulta de la primera página incorpora la visita más reciente', async () => {
    await addCurrentMonthVisits(26);
    const second = await readHistory(ana, 2);
    expect(second.status).toBe(200);
    expect(second.body.attendances).toHaveLength(1);
    const now = new Date();
    const newest = await addVisit({ at: now });
    const refreshed = await readHistory();
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.page).toBe(1);
    expect(refreshed.body.attendances[0].id).toBe(newest);
    expect(refreshed.body.summary).toMatchObject({ totalVisits: 27, lastVisitAt: now.toISOString() });
  });

  it('CP.10 - Una consulta fallida no devuelve un historial vacío y permite reintentar', async () => {
    const id = await addVisit({ at: '2026-11-03T08:00:00-05:00' });
    // Solo falla la consulta del historial. El reintento usa la consulta real.
    const query = pool.query.bind(pool);
    const spy = vi.spyOn(pool, 'query').mockImplementation((sql, ...args) => {
      if (sql.includes('LIMIT $2 OFFSET $3')) return Promise.reject(new Error('Fallo de consulta simulado'));
      return query(sql, ...args);
    });
    const failed = await readHistory();
    expect(failed.status).toBe(500);
    expect(failed.body).not.toHaveProperty('attendances');
    spy.mockRestore();
    const retried = await readHistory();
    expect(retried.status).toBe(200);
    expect(retried.body.attendances.map(visit => visit.id)).toEqual([id]);
  });

  it('CP.11 - Restringe la consulta a Gerente, Recepcionista y Entrenador', async () => {
    const denied = await readHistory(manager);
    expect(denied.status).toBe(403);
    expect(denied.body).not.toHaveProperty('attendances');
    try {
      for (const role of ['RECEPTIONIST', 'TRAINER']) {
        await pool.query('UPDATE users SET role = $1 WHERE id = $2', [role, pedro.user.id]);
        const res = await readHistory(pedro);
        expect(res.status).toBe(403);
        expect(res.body).not.toHaveProperty('attendances');
        expect(res.body).not.toHaveProperty('summary');
      }
    } finally {
      await pool.query("UPDATE users SET role = 'CLIENT' WHERE id = $1", [pedro.user.id]);
    }
  });
});
