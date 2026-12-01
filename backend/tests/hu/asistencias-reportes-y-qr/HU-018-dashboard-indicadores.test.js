import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { pool } from '../../../src/db/index.js';
import { api, closeDb, createTestClientUser, deleteTestUser, getManagerAuth } from '../../helpers.js';

const endpoint = '/api/dashboard';
const tableNames = ['attendances', 'memberships', 'payments', 'plans', 'gym_settings'];
const referenceTime = '2026-12-01T12:00:00-05:00';

describe('HU-018 - Visualizar dashboard de indicadores', () => {
  let manager;
  let client;
  let connection;
  let sequence;
  let dashboardTime;

  const readDashboard = (auth = manager) => api.get(endpoint).set(auth.headers);

  beforeAll(async () => {
    for (const key of ['DATABASE_URL', 'SUPABASE_URL']) {
      const { hostname } = new URL(process.env[key]);
      if (!['localhost', '127.0.0.1', '[::1]'].includes(hostname)) {
        throw new Error('HU-018 requiere PostgreSQL y Supabase Auth locales.');
      }
    }
    manager = await getManagerAuth();
    client = await createTestClientUser();
  });

  beforeEach(async () => {
    sequence = 0;
    dashboardTime = referenceTime;
    connection = await pool.connect();
    await connection.query('BEGIN');
    // Las consultas reales leen tablas temporales vacías, sin contar ni modificar los datos del gimnasio.
    for (const table of tableNames) {
      await connection.query(`CREATE TEMP TABLE ${table} (LIKE public.${table} INCLUDING DEFAULTS) ON COMMIT DROP`);
    }
    await connection.query("SET LOCAL TIME ZONE 'UTC'");
    vi.spyOn(pool, 'query').mockImplementation((sql, values) => connection.query(
      // Fija el reloj del dashboard para reproducir los límites de Lima en cualquier fecha de ejecución.
      sql.replace(/\bnow\(\)/gi, `TIMESTAMPTZ '${dashboardTime}'`), values,
    ));
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    if (!connection) return;
    try {
      await connection.query('ROLLBACK');
    } finally {
      connection.release();
      connection = null;
    }
  });

  afterAll(async () => {
    try {
      if (client?.user) await deleteTestUser(client.user.id);
    } finally {
      await closeDb();
    }
  });

  async function plan(id, name) {
    await connection.query(
      'INSERT INTO plans (id, name, price, duration_days) VALUES ($1, $2, 60, 30)', [id, name],
    );
  }

  async function payment(amount, at, { status = 'approved', method = 'EFECTIVO', planId = 'PLN-month' } = {}) {
    await connection.query(
      `INSERT INTO payments (id, user_id, plan_id, amount, status, payment_method_id, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [`PAY-${++sequence}`, client.user.id, planId, amount, status, method, at],
    );
  }

  async function membership(id, end, status = 'ACTIVE') {
    await connection.query(
      `INSERT INTO memberships (id, user_id, plan_id, start_date, end_date, status)
       VALUES ($1, $2, 'PLN-month', $3::date - 29, $3::date, $4)`,
      [id, client.user.id, end, status],
    );
  }

  async function visit(at, { person = client.user.id, exit = null } = {}) {
    await connection.query(
      'INSERT INTO attendances (id, user_id, created_at, exited_at) VALUES ($1, $2, $3, $4)',
      [`ATT-${++sequence}`, person, at, exit],
    );
  }

  async function capacity(limit) {
    await connection.query("INSERT INTO gym_settings (id, max_capacity) VALUES ('default', $1)", [limit]);
  }

  async function data() {
    const res = await readDashboard();
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    return res.body;
  }

  it('CP.01 - Gerencia recibe todos los indicadores y gráficos', async () => {
    expect(await data()).toMatchObject({
      kpis: { currentMonthRevenue: expect.anything(), activeMemberships: expect.any(Number), todayAccesses: expect.any(Number) },
      capacity: { maxCapacity: expect.any(Number), currentOccupancy: expect.any(Number) },
      charts: {
        revenueComparison: expect.any(Array), peakHours: expect.any(Array),
        revenueByPlan: expect.any(Array), avgAccessByDay: expect.any(Array),
      },
      tables: { upcomingExpirations: expect.any(Array) },
    });
  });

  it('CP.02 - Restringe los datos a Recepcionista, Entrenador y Cliente', async () => {
    try {
      for (const role of ['RECEPTIONIST', 'TRAINER', 'CLIENT']) {
        await connection.query('UPDATE users SET role = $1 WHERE id = $2', [role, client.user.id]);
        const response = await readDashboard(client);
        expect(response.status, role).toBe(403);
        expect(response.body).not.toHaveProperty('kpis');
        expect(response.body).not.toHaveProperty('tables');
      }
    } finally {
      await connection.query("UPDATE users SET role = 'CLIENT' WHERE id = $1", [client.user.id]);
    }
  });

  it('CP.03 - Rechaza una consulta sin sesión', async () => {
    const res = await api.get(endpoint);
    expect(res.status).toBe(401);
    expect(res.body).not.toHaveProperty('kpis');
  });

  it('CP.04 - Suma únicamente los pagos aprobados del mes', async () => {
    await payment(60, referenceTime);
    await payment(30, referenceTime, { method: 'visa' });
    await payment(40, referenceTime, { status: 'pending' });
    await payment(50, referenceTime, { status: 'rejected' });
    await payment(70, '2026-11-12T09:00:00-05:00');
    expect(Number((await data()).kpis.currentMonthRevenue)).toBe(90);
  });

  it('CP.05 - Cuenta únicamente membresías activas y vigentes', async () => {
    await membership('MEM-today', '2026-12-01');
    await membership('MEM-tomorrow', '2026-12-02');
    await membership('MEM-cancelled', '2026-12-12', 'CANCELLED');
    await membership('MEM-yesterday', '2026-11-30');
    expect((await data()).kpis.activeMemberships).toBe(2);
  });

  it('CP.06 - Distingue accesos del día y personas que siguen dentro', async () => {
    await capacity(5);
    await visit('2026-12-01T08:00:00-05:00', { exit: '2026-12-01T09:00:00-05:00' });
    await visit('2026-12-01T11:00:00-05:00');
    await visit('2026-12-01T08:00:00-05:00', {
      person: 'USR-demo-pedro', exit: '2026-12-01T09:00:00-05:00',
    });
    const result = await data();
    expect(result.kpis.todayAccesses).toBe(3);
    expect(result.capacity).toMatchObject({ currentOccupancy: 1, availableSpots: 4, isFull: false });
  });

  it('CP.07 - Marca el aforo completo al llegar al límite', async () => {
    await capacity(2);
    await visit('2026-12-01T11:00:00-05:00');
    await visit('2026-12-01T11:05:00-05:00', { person: 'USR-demo-pedro' });
    expect((await data()).capacity).toEqual({
      maxCapacity: 2, currentOccupancy: 2, availableSpots: 0, isFull: true,
    });
  });

  it('CP.08 - Asigna pagos y entradas al día y mes de Lima', async () => {
    const november = '2026-11-30T23:30:00-05:00';
    const december = '2026-12-01T00:05:00-05:00';
    await payment(60, november);
    await payment(30, december);
    await visit(november);
    await visit(december);
    const { kpis } = await data();
    expect(Number(kpis.currentMonthRevenue)).toBe(30);
    expect(kpis.todayAccesses).toBe(1);
  });

  it('CP.09 - Ordena el histórico y omite meses sin pagos aprobados', async () => {
    await payment(90, referenceTime);
    await payment(60, '2026-10-10T09:00:00-05:00');
    await payment(45, '2026-11-10T09:00:00-05:00', { status: 'pending' });
    const { revenueComparison } = (await data()).charts;
    expect(revenueComparison.map(({ year_month, total }) => [year_month, Number(total)]))
      .toEqual([['2026-10', 60], ['2026-12', 90]]);
  });

  it('CP.10 - Agrupa las entradas por hora de Lima', async () => {
    for (const time of ['08:05', '08:50', '09:00']) await visit(`2026-12-01T${time}:00-05:00`);
    expect((await data()).charts.peakHours).toEqual([
      { hour: 8, total_accesses: 2 }, { hour: 9, total_accesses: 1 },
    ]);
  });

  it('CP.11 - Los ingresos aprobados por plan representan el 80 % y 20 % del total', async () => {
    await plan('PLN-month', 'Mensual');
    await plan('PLN-week', 'Semanal');
    await payment(120, referenceTime);
    await payment(30, referenceTime, { planId: 'PLN-week' });
    await payment(50, referenceTime, { planId: 'PLN-week', status: 'rejected' });
    const breakdown = (await data()).charts.revenueByPlan;
    const total = breakdown.reduce((sum, row) => sum + Number(row.total_revenue), 0);
    expect(Object.fromEntries(breakdown.map(row => [
      row.plan_name, [Number(row.total_revenue), Math.round(Number(row.total_revenue) / total * 100)],
    ]))).toEqual({ Mensual: [120, 80], Semanal: [30, 20] });
  });

  it('CP.12 - Incluye lunes sin entradas y excluye los anteriores a los 28 días', async () => {
    for (const time of ['08:00', '09:00', '10:00']) await visit(`2026-11-16T${time}:00-05:00`);
    await visit('2026-11-30T08:00:00-05:00');
    await visit('2026-11-02T08:00:00-05:00');
    const averages = (await data()).charts.avgAccessByDay;
    expect(averages).toHaveLength(7);
    expect(averages.map(({ day_index, avg_accesses }) => [day_index, Number(avg_accesses)]))
      .toEqual([[1, 1], [2, 0], [3, 0], [4, 0], [5, 0], [6, 0], [7, 0]]);
  });

  it('CP.13 - Incluye únicamente los vencimientos activos entre hoy y siete días', async () => {
    await plan('PLN-month', 'Mensual');
    await membership('MEM-later', '2026-12-08');
    await membership('MEM-yesterday', '2026-11-30');
    await membership('MEM-today', '2026-12-01');
    await membership('MEM-outside', '2026-12-09');
    await membership('MEM-cancelled', '2026-12-03', 'CANCELLED');
    const list = (await data()).tables.upcomingExpirations;
    expect(list.map(({ id }) => id)).toEqual(['MEM-today', 'MEM-later']);
    expect(list[0]).toMatchObject({ email: client.email, plan_name: 'Mensual', end_date: '2026-12-01' });
  });

  it('CP.14 - Entrega la misma fecha contractual con base en Lima o UTC', async () => {
    await plan('PLN-month', 'Mensual');
    dashboardTime = '2026-11-28T12:00:00-05:00';
    await membership('MEM-date', '2026-11-30');
    const utc = (await data()).tables.upcomingExpirations[0];
    await connection.query("SET LOCAL TIME ZONE 'America/Lima'");
    const lima = (await data()).tables.upcomingExpirations[0];
    expect(utc.end_date).toBe('2026-11-30');
    expect(lima.end_date).toBe(utc.end_date);
  });

  it('CP.15 - El panel sin actividad devuelve ceros y listas vacías', async () => {
    const result = await data();
    expect(Number(result.kpis.currentMonthRevenue)).toBe(0);
    expect(result.kpis).toMatchObject({ activeMemberships: 0, todayAccesses: 0 });
    expect(result.capacity.currentOccupancy).toBe(0);
    expect(result.charts.revenueComparison).toEqual([]);
    expect(result.charts.peakHours).toEqual([]);
    expect(result.charts.revenueByPlan).toEqual([]);
    expect(result.charts.avgAccessByDay.map(({ avg_accesses }) => Number(avg_accesses))).toEqual(Array(7).fill(0));
    expect(result.tables.upcomingExpirations).toEqual([]);
  });

  it('CP.16 - Un fallo de consulta devuelve un error en lugar de indicadores vacíos', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const runQuery = pool.query.getMockImplementation();
    vi.mocked(pool.query).mockImplementation((sql, values) => {
      if (sql.includes('AS revenue')) return Promise.reject(new Error('Fallo simulado del dashboard'));
      return runQuery(sql, values);
    });
    const res = await readDashboard();
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Error interno al procesar el dashboard' });
  });
});
