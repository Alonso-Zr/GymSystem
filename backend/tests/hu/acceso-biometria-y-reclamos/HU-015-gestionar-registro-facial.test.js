import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { pool } from '../../../src/db/index.js';
import { deleteMembershipById, insertMembership } from '../../../src/db/memberships.js';
import { newId } from '../../../src/lib/id.js';
import {
  api,
  closeDb,
  createTestClientUser,
  deleteTestUser,
  getManagerAuth,
} from '../../helpers.js';

function makeNormalizedEmbedding(seed = 1, dims = 128) {
  const vec = Array.from({ length: dims }, (_, i) =>
    Math.sin((i + 1) * 0.41 + seed * 1.73)
  );
  const norm = Math.hypot(...vec) || 1;
  return vec.map((v) => v / norm);
}

function makeEmbeddingWithSimilarity(baseEmbedding, targetSimilarity) {
  const orthogonal = baseEmbedding.map((_, i) => (i % 2 === 0 ? 1 : -1));
  const dot = orthogonal.reduce((sum, val, i) => sum + val * baseEmbedding[i], 0);
  const proj = orthogonal.map((val, i) => val - dot * baseEmbedding[i]);
  const projNorm = Math.hypot(...proj) || 1;
  const unitProj = proj.map((v) => v / projNorm);

  const sim = Math.max(-1, Math.min(1, targetSimilarity));
  const mixed = baseEmbedding.map(
    (v, i) => sim * v + Math.sqrt(1 - sim * sim) * unitProj[i]
  );
  const finalNorm = Math.hypot(...mixed) || 1;
  return mixed.map((v) => v / finalNorm);
}

async function getTableColumns(tableName) {
  const { rows } = await pool.query(
    `SELECT column_name
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1`,
    [tableName]
  );
  return new Set(rows.map((r) => r.column_name));
}

async function resolveValidNivelClases() {
  const { rows } = await pool.query(
    `SELECT pg_get_constraintdef(c.oid) AS def
     FROM pg_constraint c
     JOIN pg_class t ON c.conrelid = t.oid
     JOIN pg_namespace n ON t.relnamespace = n.oid
     WHERE n.nspname = 'public'
       AND t.relname = 'plans'
       AND c.conname = 'plans_nivel_clases_check'`
  );

  const def = rows[0]?.def || '';
  const matches = [...def.matchAll(/'([^']+)'/g)].map((m) => m[1]);

  if (matches.length > 0) {
    const preferred = ['Basico', 'basico', 'BASICO', 'Básico', 'Intermedio', 'Avanzado'];
    for (const candidate of preferred) {
      if (matches.includes(candidate)) return candidate;
    }
    return matches[0];
  }

  return 'Basico';
}

async function cleanupUserByDocument(tipoDocumento, numeroDocumento) {
  const { rows } = await pool.query(
    `SELECT id FROM users WHERE tipo_documento = $1 AND numero_documento = $2`,
    [tipoDocumento, numeroDocumento]
  );
  for (const row of rows) {
    await pool.query('DELETE FROM attendances WHERE user_id = $1', [row.id]).catch(() => {});
    await pool.query('DELETE FROM client_facials WHERE user_id = $1', [row.id]).catch(() => {});
    await pool.query('DELETE FROM memberships WHERE user_id = $1', [row.id]).catch(() => {});
    await deleteTestUser(row.id);
  }
}

async function cleanupTestEntities({ users = [], memberships = [], plans = [] }) {
  for (const user of users) {
    const userId = typeof user === 'string' ? user : user?.id;
    if (!userId) continue;
    await pool.query('DELETE FROM attendances WHERE user_id = $1', [userId]).catch(() => {});
    await pool.query('DELETE FROM client_facials WHERE user_id = $1', [userId]).catch(() => {});
  }

  for (const membershipId of memberships) {
    if (!membershipId) continue;
    await deleteMembershipById(membershipId).catch(() => {});
    await pool.query('DELETE FROM memberships WHERE id = $1', [membershipId]).catch(() => {});
  }

  for (const user of users) {
    await deleteTestUser(user).catch(() => {});
    const userId = typeof user === 'string' ? user : user?.id;
    if (userId) {
      await pool.query('DELETE FROM users WHERE id = $1', [userId]).catch(() => {});
    }
  }

  for (const planId of plans) {
    if (!planId) continue;
    await pool.query('DELETE FROM plans WHERE id = $1', [planId]).catch(() => {});
  }
}

async function getReceptionistAuth(trackUser) {
  const receptionistEmail = 'recepcionista.hu015@example.com';
  const receptionistPassword = 'TestPassword123!';

  await cleanupUserByDocument('dni', '79001199');

  const regRes = await api.post('/api/auth/register').send({
    email: receptionistEmail,
    password: receptionistPassword,
    first_name: 'Carla',
    last_name: 'Ríos Vega',
    tipo_documento: 'dni',
    numero_documento: '79001199',
    phone: '987654399',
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
    email: receptionistEmail,
    password: receptionistPassword,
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

async function createSpecifiedClientWithMembership({
  firstName,
  lastName,
  tipoDocumento = 'dni',
  numeroDocumento,
  email,
  phone = '987654321',
  dateOfBirth = '1996-08-20',
  planName,
  trackUser,
  trackPlan,
  trackMembership,
}) {
  await cleanupUserByDocument(tipoDocumento, numeroDocumento);

  const regRes = await api.post('/api/auth/register').send({
    email,
    password: 'TestPassword123!',
    first_name: firstName,
    last_name: lastName,
    tipo_documento: tipoDocumento,
    numero_documento: numeroDocumento,
    phone,
    date_of_birth: dateOfBirth,
    acceptTerms: true,
  });

  if (regRes.status !== 201 || !regRes.body.user) {
    throw new Error(
      `No se pudo crear cliente de prueba (${numeroDocumento}): ${regRes.status} ${JSON.stringify(regRes.body)}`
    );
  }

  const user = regRes.body.user;
  trackUser(user);

  const planCols = await getTableColumns('plans');
  const planId = newId('pln');
  const cols = ['id'];
  const vals = [planId];

  if (planCols.has('name')) {
    cols.push('name');
    vals.push(planName || `Plan Mensual (${planId})`);
  }
  if (planCols.has('nivel_clases')) {
    cols.push('nivel_clases');
    vals.push(await resolveValidNivelClases());
  }
  if (planCols.has('description')) {
    cols.push('description');
    vals.push('Plan mensual con acceso general');
  }
  if (planCols.has('price')) {
    cols.push('price');
    vals.push(80.0);
  }
  if (planCols.has('duration_days')) {
    cols.push('duration_days');
    vals.push(30);
  }
  if (planCols.has('is_active')) {
    cols.push('is_active');
    vals.push(true);
  }

  const placeholders = vals.map((_, i) => `$${i + 1}`).join(', ');
  await pool.query(`INSERT INTO plans (${cols.join(', ')}) VALUES (${placeholders})`, vals);
  trackPlan(planId);

  const membershipId = newId('mem');
  await insertMembership({
    id: membershipId,
    userId: user.id,
    planId,
    durationDays: 30,
  });
  trackMembership(membershipId);

  return { user, planId, membershipId };
}

describe('HU-015 - Gestionar registro facial de clientes (CP-01 a CP-08)', () => {
  const createdUsers = [];
  const createdMemberships = [];
  const createdPlans = [];

  afterEach(async () => {
    const usersBatch = createdUsers.splice(0, createdUsers.length);
    const membershipsBatch = createdMemberships.splice(0, createdMemberships.length);
    const plansBatch = createdPlans.splice(0, createdPlans.length);

    await cleanupTestEntities({
      users: usersBatch,
      memberships: membershipsBatch,
      plans: plansBatch,
    });
  });

  afterAll(async () => {
    await cleanupTestEntities({
      users: createdUsers.splice(0, createdUsers.length),
      memberships: createdMemberships.splice(0, createdMemberships.length),
      plans: createdPlans.splice(0, createdPlans.length),
    });
    await closeDb();
  });

  it('CP-01: Registro facial inicial válido guarda el rostro del cliente', async () => {
    const manager = await getManagerAuth();
    const { user } = await createSpecifiedClientWithMembership({
      firstName: 'Valeria',
      lastName: 'Mendoza Cruz',
      numeroDocumento: '73112233',
      email: 'valeria.mendoza@example.com',
      phone: '987654311',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const initialEmbedding = makeNormalizedEmbedding(101);
    const registerRes = await api
      .post('/api/access/register-face')
      .set(manager.headers)
      .send({
        userId: user.id,
        embedding: initialEmbedding,
      });

    expect(registerRes.status).toBe(200);
    expect(registerRes.body.success).toBe(true);

    const { rows } = await pool.query(
      'SELECT user_id, embedding FROM client_facials WHERE user_id = $1',
      [user.id]
    );
    expect(rows).toHaveLength(1);
  });

  it('CP-02: Actualización de rostro válida reemplaza el descriptor del mismo cliente', async () => {
    const manager = await getManagerAuth();
    const { user } = await createSpecifiedClientWithMembership({
      firstName: 'Mateo',
      lastName: 'Salazar Ríos',
      numeroDocumento: '73223344',
      email: 'mateo.salazar@example.com',
      phone: '987654312',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const firstEmbedding = makeNormalizedEmbedding(202);
    const firstRes = await api
      .post('/api/access/register-face')
      .set(manager.headers)
      .send({ userId: user.id, embedding: firstEmbedding });
    expect(firstRes.status).toBe(200);

    const updatedEmbedding = makeEmbeddingWithSimilarity(firstEmbedding, 0.88);
    const updateRes = await api
      .post('/api/access/register-face')
      .set(manager.headers)
      .send({ userId: user.id, embedding: updatedEmbedding });

    expect(updateRes.status).toBe(200);
    expect(updateRes.body.success).toBe(true);

    const { rows } = await pool.query(
      'SELECT embedding FROM client_facials WHERE user_id = $1',
      [user.id]
    );
    expect(rows).toHaveLength(1);
    const saved =
      typeof rows[0].embedding === 'string'
        ? JSON.parse(rows[0].embedding)
        : rows[0].embedding;
    expect(saved[0]).toBeCloseTo(updatedEmbedding[0], 5);
  });

  it('CP-03: Registro sin rostros en la cámara impide guardar el rostro', async () => {
    const manager = await getManagerAuth();
    const { user } = await createSpecifiedClientWithMembership({
      firstName: 'Camila',
      lastName: 'Vargas León',
      numeroDocumento: '73334455',
      email: 'camila.vargas@example.com',
      phone: '987654313',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const emptyRes = await api
      .post('/api/access/register-face')
      .set(manager.headers)
      .send({ userId: user.id, embedding: [] });
    expect(emptyRes.status).toBe(400);
    expect(emptyRes.body.success).toBe(false);

    const nullRes = await api
      .post('/api/users/register-face')
      .set(manager.headers)
      .send({ userId: user.id, embedding: null });
    expect(nullRes.status).toBe(400);
    expect(nullRes.body.success).toBe(false);

    const { rows } = await pool.query(
      'SELECT user_id FROM client_facials WHERE user_id = $1',
      [user.id]
    );
    expect(rows).toHaveLength(0);
  });

  it('CP-04: Actualización sin rostros en la cámara impide sobrescribir el rostro existente', async () => {
    const manager = await getManagerAuth();
    const { user } = await createSpecifiedClientWithMembership({
      firstName: 'Diego',
      lastName: 'Castillo Mora',
      numeroDocumento: '73445566',
      email: 'diego.castillo@example.com',
      phone: '987654314',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const originalEmbedding = makeNormalizedEmbedding(303);
    const setupRes = await api
      .post('/api/access/register-face')
      .set(manager.headers)
      .send({ userId: user.id, embedding: originalEmbedding });
    expect(setupRes.status).toBe(200);

    const failedUpdateRes = await api
      .post('/api/access/register-face')
      .set(manager.headers)
      .send({ userId: user.id, embedding: [] });

    expect(failedUpdateRes.status).toBe(400);
    expect(failedUpdateRes.body.success).toBe(false);

    const { rows } = await pool.query(
      'SELECT embedding FROM client_facials WHERE user_id = $1',
      [user.id]
    );
    expect(rows).toHaveLength(1);
    const saved =
      typeof rows[0].embedding === 'string'
        ? JSON.parse(rows[0].embedding)
        : rows[0].embedding;
    expect(saved[0]).toBeCloseTo(originalEmbedding[0], 5);
  });

  it('CP-05: Registro con rostro existente en el sistema muestra error y no registra', async () => {
    const manager = await getManagerAuth();

    const { user: clientA } = await createSpecifiedClientWithMembership({
      firstName: 'Lucía',
      lastName: 'Paredes Gil',
      numeroDocumento: '73556677',
      email: 'lucia.paredes@example.com',
      phone: '987654315',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const { user: clientB } = await createSpecifiedClientWithMembership({
      firstName: 'Andrés',
      lastName: 'Quispe Luna',
      numeroDocumento: '73667788',
      email: 'andres.quispe@example.com',
      phone: '987654316',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const faceA = makeNormalizedEmbedding(404);
    const regARes = await api
      .post('/api/access/register-face')
      .set(manager.headers)
      .send({ userId: clientA.id, embedding: faceA });
    expect(regARes.status).toBe(200);

    const duplicateFaceForB = makeEmbeddingWithSimilarity(faceA, 0.85);
    const regBRes = await api
      .post('/api/access/register-face')
      .set(manager.headers)
      .send({ userId: clientB.id, embedding: duplicateFaceForB });

    expect(regBRes.status).toBe(400);
    expect(regBRes.body.success).toBe(false);
    expect(regBRes.body.message).toMatch(/ya se encuentra registrado|otra cuenta/i);

    const { rows } = await pool.query(
      'SELECT user_id FROM client_facials WHERE user_id = $1',
      [clientB.id]
    );
    expect(rows).toHaveLength(0);
  });

  it('CP-06: Actualización con rostro existente en el sistema muestra error y conserva el rostro previo', async () => {
    const manager = await getManagerAuth();

    const { user: clientA } = await createSpecifiedClientWithMembership({
      firstName: 'Elena',
      lastName: 'Navarro Paz',
      numeroDocumento: '73778899',
      email: 'elena.navarro@example.com',
      phone: '987654317',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const { user: clientB } = await createSpecifiedClientWithMembership({
      firstName: 'Jorge',
      lastName: 'Huamán Cruz',
      numeroDocumento: '73889900',
      email: 'jorge.huaman@example.com',
      phone: '987654318',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const faceA = makeNormalizedEmbedding(505);
    const faceB = makeNormalizedEmbedding(606);

    expect(
      (
        await api
          .post('/api/access/register-face')
          .set(manager.headers)
          .send({ userId: clientA.id, embedding: faceA })
      ).status
    ).toBe(200);

    expect(
      (
        await api
          .post('/api/access/register-face')
          .set(manager.headers)
          .send({ userId: clientB.id, embedding: faceB })
      ).status
    ).toBe(200);

    const collidingUpdateRes = await api
      .post('/api/access/register-face')
      .set(manager.headers)
      .send({
        userId: clientB.id,
        embedding: makeEmbeddingWithSimilarity(faceA, 0.85),
      });

    expect(collidingUpdateRes.status).toBe(400);
    expect(collidingUpdateRes.body.success).toBe(false);
    expect(collidingUpdateRes.body.message).toMatch(/ya se encuentra registrado|otra cuenta/i);

    const { rows } = await pool.query(
      'SELECT embedding FROM client_facials WHERE user_id = $1',
      [clientB.id]
    );
    const savedB =
      typeof rows[0].embedding === 'string'
        ? JSON.parse(rows[0].embedding)
        : rows[0].embedding;
    expect(savedB[0]).toBeCloseTo(faceB[0], 5);
  });

  it('CP-07: Listar clientes para registro (RECEPTIONIST) devuelve clientes sin registro facial', async () => {
    const receptionist = await getReceptionistAuth((u) => createdUsers.push(u));

    const { user: pendingClient } = await createSpecifiedClientWithMembership({
      firstName: 'Valeria',
      lastName: 'Mendoza Cruz',
      numeroDocumento: '73112233',
      email: 'valeria.mendoza.cp07@example.com',
      phone: '987654311',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const { user: registeredClient } = await createSpecifiedClientWithMembership({
      firstName: 'Mateo',
      lastName: 'Salazar Ríos',
      numeroDocumento: '73223344',
      email: 'mateo.salazar.cp07@example.com',
      phone: '987654312',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const regFaceRes = await api
      .post('/api/access/register-face')
      .set(receptionist.headers)
      .send({
        userId: registeredClient.id,
        embedding: makeNormalizedEmbedding(707),
      });
    expect(regFaceRes.status).toBe(200);

    const listRes = await api
      .get('/api/users/pending-face')
      .set(receptionist.headers);

    expect(listRes.status).toBe(200);
    expect(Array.isArray(listRes.body)).toBe(true);
    expect(listRes.body.some((u) => u.id === pendingClient.id)).toBe(true);
    expect(listRes.body.some((u) => u.id === registeredClient.id)).toBe(false);
  });

  it('CP-08: Listar clientes para actualización (RECEPTIONIST) devuelve clientes con registro facial', async () => {
    const receptionist = await getReceptionistAuth((u) => createdUsers.push(u));

    const { user: pendingClient } = await createSpecifiedClientWithMembership({
      firstName: 'Camila',
      lastName: 'Vargas León',
      numeroDocumento: '73334455',
      email: 'camila.vargas.cp08@example.com',
      phone: '987654313',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const { user: registeredClient } = await createSpecifiedClientWithMembership({
      firstName: 'Diego',
      lastName: 'Castillo Mora',
      numeroDocumento: '73445566',
      email: 'diego.castillo.cp08@example.com',
      phone: '987654314',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const regFaceRes = await api
      .post('/api/access/register-face')
      .set(receptionist.headers)
      .send({
        userId: registeredClient.id,
        embedding: makeNormalizedEmbedding(808),
      });
    expect(regFaceRes.status).toBe(200);

    const listRes = await api
      .get('/api/users/registered-face')
      .set(receptionist.headers);

    expect(listRes.status).toBe(200);
    expect(Array.isArray(listRes.body)).toBe(true);
    expect(listRes.body.some((u) => u.id === registeredClient.id)).toBe(true);
    expect(listRes.body.some((u) => u.id === pendingClient.id)).toBe(false);
  });

  it('CP-09: Los listados de registro y actualización facial excluyen clientes sin membresía activa', async () => {
    const receptionist = await getReceptionistAuth((u) => createdUsers.push(u));
    const noMemClient = await createTestClientUser();
    createdUsers.push(noMemClient.user);

    const pendingRes = await api
      .get('/api/users/pending-face')
      .set(receptionist.headers);
    expect(pendingRes.status).toBe(200);
    expect(pendingRes.body.some((u) => u.id === noMemClient.user.id)).toBe(false);

    await api
      .post('/api/access/register-face')
      .set(receptionist.headers)
      .send({
        userId: noMemClient.user.id,
        embedding: makeNormalizedEmbedding(909),
      });

    const regRes = await api
      .get('/api/users/registered-face')
      .set(receptionist.headers);
    expect(regRes.status).toBe(200);
    expect(regRes.body.some((u) => u.id === noMemClient.user.id)).toBe(false);
  });
});