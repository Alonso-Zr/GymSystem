import 'dotenv/config';
import { randomInt, randomUUID } from 'node:crypto';
import request from 'supertest';
import app from '../src/app.js';
import { pool } from '../src/db/index.js';
import { newId } from '../src/lib/id.js';
import { supabaseAdmin } from '../src/lib/supabaseClient.js';

let cachedManagerToken = null;

export const api = request(app);

export const getManagerAuth = async () => {
  if (cachedManagerToken) return cachedManagerToken;

  const res = await api
    .post('/api/auth/login')
    .send({
      email: process.env.INITIAL_MANAGER_EMAIL,
      password: process.env.INITIAL_MANAGER_PASSWORD,
    });

  if (res.status !== 200 || !res.body.access_token) {
    throw new Error(`Failed to log in as manager during test setup: ${res.status} ${JSON.stringify(res.body)}`);
  }

  cachedManagerToken = {
    token: res.body.access_token,
    user: res.body.user,
    headers: {
      Authorization: `Bearer ${res.body.access_token}`,
    },
  };

  return cachedManagerToken;
};

export const createTestClientUser = async (customEmailOrOverrides = null) => {
  const overrides = typeof customEmailOrOverrides === 'string'
    ? { email: customEmailOrOverrides }
    : (customEmailOrOverrides || {});
  const email = overrides.email || `client_test_${Date.now()}_${Math.floor(Math.random() * 1000)}@gymtest.com`;
  const dni = overrides.numero_documento || String(Math.floor(10000000 + Math.random() * 90000000));
  const password = overrides.password || 'TestPassword123!';

  const regRes = await api
    .post('/api/auth/register')
    .send({
      email,
      password,
      first_name: overrides.first_name || 'Test',
      last_name: overrides.last_name || 'Client',
      tipo_documento: overrides.tipo_documento || 'dni',
      numero_documento: dni,
      phone: overrides.phone || '987654321',
      date_of_birth: overrides.date_of_birth || '1998-04-12',
      acceptTerms: true,
    });

  if (regRes.status !== 201) {
    throw new Error(`Failed to register test client: ${regRes.status} ${JSON.stringify(regRes.body)}`);
  }

  const loginRes = await api
    .post('/api/auth/login')
    .send({ email, password });

  return {
    email,
    password,
    dni,
    tipo_documento: 'dni',
    numero_documento: dni,
    user: regRes.body.user,
    token: loginRes.body.access_token,
    headers: {
      Authorization: `Bearer ${loginRes.body.access_token}`,
    },
  };
};

export const deleteTestUser = async (userOrId) => {
  if (!userOrId) return;
  try {
    const id = typeof userOrId === 'object' && userOrId !== null
      ? userOrId.id || userOrId.supabase_user_id
      : userOrId;

    if (!id) return;

    // Si es un UUID de Supabase (36 caracteres con guiones, sin prefijo USR)
    if (typeof id === 'string' && id.length === 36 && id.includes('-') && !id.startsWith('USR-')) {
      await supabaseAdmin.auth.admin.deleteUser(id);
      await pool.query('DELETE FROM users WHERE supabase_user_id = $1', [id]);
      return;
    }

    // Si es un ID de usuario de nuestra base de datos (ej. USR-...)
    const { rows } = await pool.query('SELECT supabase_user_id FROM users WHERE id = $1', [id]);
    const supabaseId = rows[0]?.supabase_user_id;

    if (supabaseId) {
      await supabaseAdmin.auth.admin.deleteUser(supabaseId);
    }
    await pool.query('DELETE FROM users WHERE id = $1', [id]);
  } catch {
    // Ignore cleanup errors
  }
};

export const closeDb = async () => {
  try {
    await pool.end();
  } catch {
    // Already closed or not connected
  }
};

export const CLASSES_URL = '/api/classes';

const bearer = (token) => ({ Authorization: `Bearer ${token}` });

export const createStaff = async (tracker, { role = 'TRAINER', first_name = 'Rosa', last_name = 'Entrenadora' } = {}) => {
  const manager = await getManagerAuth();
  const data = {
    email: `staff-${role.toLowerCase()}-${randomUUID()}@gymtest.com`,
    password: 'TestGym123!',
    first_name,
    last_name,
    role,
    tipo_documento: 'dni',
    numero_documento: String(randomInt(10000000, 100000000)),
    phone: '900000005',
    date_of_birth: '1994-03-10',
    ...(role === 'TRAINER' ? { specialty: 'Clases grupales' } : {}),
  };
  const res = await api.post('/api/users').set(manager.headers).send(data);
  if (res.status !== 201) {
    throw new Error(`No se pudo crear ${role}: ${res.status} ${JSON.stringify(res.body)}`);
  }
  tracker.users.add(res.body.user.id);
  const login = await api.post('/api/auth/login').send({ email: data.email, password: data.password });
  return { user: res.body.user, headers: bearer(login.body.access_token) };
};

async function getReceptionistAuth(trackUser) {
  const email = 'recepcionista.hu014@example.com';
  const password = 'TestPassword123!';

  await cleanupUserByDocument('dni', '79001188');

  const regRes = await api.post('/api/auth/register').send({
    email,
    password,
    first_name: 'Carla',
    last_name: 'Ríos Vega',
    tipo_documento: 'dni',
    numero_documento: '79001188',
    phone: '987654388',
    date_of_birth: '1997-04-10',
    acceptTerms: true,
  });

  if (regRes.status === 201 && regRes.body.user) {
    if (trackUser) trackUser(regRes.body.user);
    await pool.query(
      `UPDATE users SET role = 'RECEPTIONIST', is_active = true WHERE id = $1`,
      [regRes.body.user.id]
    );
  }

  const loginRes = await api.post('/api/auth/login').send({
    email,
    password,
  });

  if (loginRes.status !== 200 || !loginRes.body.access_token) {
    throw new Error(
      `No se pudo autenticar recepcionista de prueba: ${loginRes.status} ${JSON.stringify(loginRes.body)}`
    );
  }

  return {
    user: loginRes.body.user,
    token: loginRes.body.access_token,
    headers: { Authorization: `Bearer ${loginRes.body.access_token}` },
  };
}

export const ensurePlan = async (tracker, nivelClases = 'todas') => {
  const { rows } = await pool.query(
    'SELECT id FROM plans WHERE nivel_clases = $1 AND is_active = true LIMIT 1',
    [nivelClases]
  );
  if (rows.length > 0) return rows[0].id;
  const planId = newId('PLN');
  await pool.query(
    `INSERT INTO plans (id, name, description, price, duration_days, nivel_clases, is_active)
     VALUES ($1, $2, 'Plan de prueba', 99.90, 30, $3, true)`,
    [planId, `Plan Test ${nivelClases} ${planId}`, nivelClases]
  );
  tracker.plans?.add(planId);
  return planId;
};

export const giveMembership = async (tracker, userId, nivelClases = 'todas') => {
  const id = newId('MEM');
  const planId = await ensurePlan(tracker, nivelClases);
  await pool.query(
    `INSERT INTO memberships (id, user_id, plan_id, status, start_date, end_date)
     VALUES ($1, $2, $3, 'ACTIVE', (now() AT TIME ZONE 'America/Lima')::date,
             (now() AT TIME ZONE 'America/Lima')::date + INTERVAL '30 days')`,
    [id, userId, planId]
  );
  tracker.memberships.add(id);
  return id;
};

export const createClient = async (tracker, nivelClases = 'todas') => {
  const client = await createTestClientUser();
  tracker.users.add(client.user.id);
  if (nivelClases) await giveMembership(tracker, client.user.id, nivelClases);
  return client;
};

export const classData = (trainerId, changes = {}) => ({
  nombre_clase: 'Funcional HU',
  descripcion: 'Clase de prueba',
  entrenador_id: trainerId,
  sala: 'Sala 4',
  dia_semana: 6,
  hora_inicio: '07:00',
  hora_fin: '08:00',
  cupo_maximo: 10,
  ...changes,
});

export const createClass = async (tracker, trainerId, changes = {}) => {
  const manager = await getManagerAuth();
  const res = await api.post(CLASSES_URL).set(manager.headers).send(classData(trainerId, changes));
  if (res.body.class?.id) tracker.classes.add(res.body.class.id);
  return res;
};

export const addDays = (isoDate, days) => {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export const newTracker = () => ({ users: new Set(), classes: new Set(), memberships: new Set(), plans: new Set() });

export const cleanup = async (tracker) => {
  for (const id of tracker.classes) {
    await pool.query('DELETE FROM class_enrollments WHERE class_id = $1', [id]);
    await pool.query('DELETE FROM classes WHERE id = $1', [id]);
  }
  for (const id of tracker.memberships) {
    await pool.query('DELETE FROM memberships WHERE id = $1', [id]);
  }
  for (const id of tracker.plans ?? []) {
    await pool.query('DELETE FROM plans WHERE id = $1', [id]).catch(() => {});
  }
  for (const id of tracker.users) await deleteTestUser(id);
};
