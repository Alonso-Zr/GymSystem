import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { findAttendanceById, insertAttendance } from '../../../src/db/attendances.js';
import { getCapacityStatus } from '../../../src/db/dashboard.js';
import { pool } from '../../../src/db/index.js';
import { deleteMembershipById, insertMembership } from '../../../src/db/memberships.js';
import { newId } from '../../../src/lib/id.js';
import {
  api,
  closeDb,
  deleteTestUser,
  getManagerAuth,
} from '../../helpers.js';

function makeNormalizedEmbedding(seed = 1, dims = 128) {
  const vec = Array.from({ length: dims }, (_, i) =>
    Math.sin((i + 1) * 0.37 + seed * 1.91)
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

async function cleanupTestEntities({ users = [], memberships = [], plans = [], attendanceIds = [] }) {
  for (const attId of attendanceIds) {
    if (!attId) continue;
    await pool.query('DELETE FROM attendances WHERE id = $1', [attId]).catch(() => {});
  }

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

async function createSpecifiedClientWithMembership({
  firstName,
  lastName,
  tipoDocumento = 'dni',
  numeroDocumento,
  email,
  phone = '987654321',
  dateOfBirth = '1995-03-15',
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
    vals.push('Plan mensual activo para control de salida');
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

describe('HU-016 - Registrar salida del gimnasio (CP-01 a CP-06)', () => {
  const createdUsers = [];
  const createdMemberships = [];
  const createdPlans = [];
  const createdAttendanceIds = [];

  afterEach(async () => {
    await cleanupTestEntities({
      attendanceIds: createdAttendanceIds.splice(0, createdAttendanceIds.length),
      users: createdUsers.splice(0, createdUsers.length),
      memberships: createdMemberships.splice(0, createdMemberships.length),
      plans: createdPlans.splice(0, createdPlans.length),
    });
  });

  afterAll(async () => {
    await cleanupTestEntities({
      attendanceIds: createdAttendanceIds.splice(0, createdAttendanceIds.length),
      users: createdUsers.splice(0, createdUsers.length),
      memberships: createdMemberships.splice(0, createdMemberships.length),
      plans: createdPlans.splice(0, createdPlans.length),
    });
    await closeDb();
  });

  it('CP-01: Salida válida por documento (DNI 40112233) cierra visita activa y reduce aforo en 1', async () => {
    const manager = await getManagerAuth();
    const { user, membershipId } = await createSpecifiedClientWithMembership({
      firstName: 'Diego',
      lastName: 'Ramos Soto',
      numeroDocumento: '40112233',
      email: 'diego.ramos.cp01@example.com',
      phone: '987650101',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const attId = newId('att');
    await insertAttendance({
      id: attId,
      userId: user.id,
      membershipId,
      registeredBy: manager.user?.id || null,
      entryMethod: 'acceso_manual',
    });
    createdAttendanceIds.push(attId);

    const capacityBefore = await getCapacityStatus();
    const res = await api
      .post('/api/access/confirm-exit')
      .set(manager.headers)
      .send({
        tipo_documento: 'dni',
        numero_documento: '40112233',
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.status).toBe('EXIT_REGISTERED');
    expect(res.body.message).toBeTruthy();
    expect(res.body.client?.id).toBe(user.id);
    expect(res.body.attendance?.id).toBe(attId);
    expect(res.body.attendance?.exitedAt).toBeTruthy();

    const updated = await findAttendanceById(attId);
    expect(updated?.exited_at).toBeTruthy();

    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(Math.max(0, capacityBefore.currentOccupancy - 1));
  });

  it('CP-02: Salida válida por reconocimiento facial identifica cliente y reduce aforo en 1', async () => {
    const manager = await getManagerAuth();
    const { user, membershipId } = await createSpecifiedClientWithMembership({
      firstName: 'Valeria',
      lastName: 'Nuñez Paz',
      numeroDocumento: '40223344',
      email: 'valeria.nunez.cp02@example.com',
      phone: '987650102',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const faceEmbedding = makeNormalizedEmbedding(404);
    const regFace = await api
      .post('/api/access/register-face')
      .set(manager.headers)
      .send({ userId: user.id, embedding: faceEmbedding });
    expect(regFace.status).toBe(200);

    const attId = newId('att');
    await insertAttendance({
      id: attId,
      userId: user.id,
      membershipId,
      registeredBy: manager.user?.id || null,
      entryMethod: 'facial',
    });
    createdAttendanceIds.push(attId);

    const identifyRes = await api
      .post('/api/access/identify-face')
      .set(manager.headers)
      .send({ faceEmbedding });
    expect(identifyRes.status).toBe(200);
    expect(identifyRes.body.client?.id).toBe(user.id);

    const capacityBefore = await getCapacityStatus();
    const exitRes = await api
      .post('/api/access/confirm-exit')
      .set(manager.headers)
      .send({ userId: identifyRes.body.client.id });

    expect(exitRes.status).toBe(200);
    expect(exitRes.body.success).toBe(true);
    expect(exitRes.body.status).toBe('EXIT_REGISTERED');
    expect(exitRes.body.message).toBeTruthy();
    expect(exitRes.body.attendance?.exitedAt).toBeTruthy();

    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(Math.max(0, capacityBefore.currentOccupancy - 1));
  });

  it('CP-03: Salida por documento (DNI 40334455) sin ingreso previo activo deniega y no altera aforo', async () => {
    const manager = await getManagerAuth();
    await createSpecifiedClientWithMembership({
      firstName: 'Marco',
      lastName: 'Silva Vera',
      numeroDocumento: '40334455',
      email: 'marco.silva.cp03@example.com',
      phone: '987650103',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const capacityBefore = await getCapacityStatus();
    const res = await api
      .post('/api/access/confirm-exit')
      .set(manager.headers)
      .send({
        tipo_documento: 'dni',
        numero_documento: '40334455',
      });

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
    expect(res.body.code).toBe('NO_OPEN_ENTRY');
    expect(res.body.error).toBeTruthy();

    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(capacityBefore.currentOccupancy);
  });

  it('CP-04: Salida por reconocimiento facial sin ingreso previo activo deniega y no altera aforo', async () => {
    const manager = await getManagerAuth();
    const { user } = await createSpecifiedClientWithMembership({
      firstName: 'Lucía',
      lastName: 'Vega Díaz',
      numeroDocumento: '40445566',
      email: 'lucia.vega.cp04@example.com',
      phone: '987650104',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const faceEmbedding = makeNormalizedEmbedding(414);
    const regFace = await api
      .post('/api/access/register-face')
      .set(manager.headers)
      .send({ userId: user.id, embedding: faceEmbedding });
    expect(regFace.status).toBe(200);

    const identifyRes = await api
      .post('/api/access/identify-face')
      .set(manager.headers)
      .send({ faceEmbedding });
    expect(identifyRes.status).toBe(200);
    expect(identifyRes.body.client?.id).toBe(user.id);

    const capacityBefore = await getCapacityStatus();
    const exitRes = await api
      .post('/api/access/confirm-exit')
      .set(manager.headers)
      .send({ userId: identifyRes.body.client.id });

    expect(exitRes.status).toBe(409);
    expect(exitRes.body.success).toBe(false);
    expect(exitRes.body.code).toBe('NO_OPEN_ENTRY');
    expect(exitRes.body.error).toBeTruthy();

    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(capacityBefore.currentOccupancy);
  });

  it('CP-05: Documento no encontrado (DNI 99999999) impide registrar salida y muestra mensaje', async () => {
    const manager = await getManagerAuth();
    await cleanupUserByDocument('dni', '99999999');

    const notFoundRes = await api
      .post('/api/access/confirm-exit')
      .set(manager.headers)
      .send({ tipo_documento: 'dni', numero_documento: '99999999' });

    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.body.success).toBe(false);
    expect(notFoundRes.body.code).toBe('USER_NOT_FOUND');
    expect(notFoundRes.body.error).toBeTruthy();
  });

  it('CP-06: Rostro no reconocido rechaza la salida, muestra mensaje y mantiene el aforo intacto', async () => {
    const manager = await getManagerAuth();
    const { user } = await createSpecifiedClientWithMembership({
      firstName: 'Lucía',
      lastName: 'Vega Díaz',
      numeroDocumento: '40445566',
      email: 'lucia.vega.cp06@example.com',
      phone: '987650104',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const registeredEmbedding = makeNormalizedEmbedding(505);
    const regFace = await api
      .post('/api/access/register-face')
      .set(manager.headers)
      .send({ userId: user.id, embedding: registeredEmbedding });
    expect(regFace.status).toBe(200);

    const unknownEmbedding = makeEmbeddingWithSimilarity(registeredEmbedding, 0.25);
    const capacityBefore = await getCapacityStatus();

    const idRes = await api
      .post('/api/access/identify-face')
      .set(manager.headers)
      .send({ faceEmbedding: unknownEmbedding });

    expect(idRes.status).toBe(404);
    expect(idRes.body.success).toBe(false);
    expect(idRes.body.error).toBeTruthy();

    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(capacityBefore.currentOccupancy);
  });

  it('CP-07: Salida válida por Carné de Extranjería cierra visita activa y reduce aforo en 1', async () => {
    const manager = await getManagerAuth();
    const { user, membershipId } = await createSpecifiedClientWithMembership({
      firstName: 'Sofía',
      lastName: 'Mendoza Gil',
      tipoDocumento: 'carnet_extranjeria',
      numeroDocumento: '001234567',
      email: 'sofia.mendoza.cp02@example.com',
      phone: '987650105',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const attId = newId('att');
    await insertAttendance({
      id: attId,
      userId: user.id,
      membershipId,
      registeredBy: manager.user?.id || null,
      entryMethod: 'acceso_manual',
    });
    createdAttendanceIds.push(attId);

    const capacityBefore = await getCapacityStatus();
    const res = await api
      .post('/api/access/confirm-exit')
      .set(manager.headers)
      .send({ tipo_documento: 'carnet_extranjeria', numero_documento: '001234567' });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('EXIT_REGISTERED');
    expect(res.body.attendance?.exitedAt).toBeTruthy();
    expect((await getCapacityStatus()).currentOccupancy).toBe(Math.max(0, capacityBefore.currentOccupancy - 1));
  });

  it('CP-08: Salida válida por Pasaporte cierra visita activa y reduce aforo en 1', async () => {
    const manager = await getManagerAuth();
    const { user, membershipId } = await createSpecifiedClientWithMembership({
      firstName: 'Lucas',
      lastName: 'Paz Ríos',
      tipoDocumento: 'pasaporte',
      numeroDocumento: 'A12345678',
      email: 'lucas.paz.cp03@example.com',
      phone: '987650106',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const attId = newId('att');
    await insertAttendance({
      id: attId,
      userId: user.id,
      membershipId,
      registeredBy: manager.user?.id || null,
      entryMethod: 'acceso_manual',
    });
    createdAttendanceIds.push(attId);

    const capacityBefore = await getCapacityStatus();
    const res = await api
      .post('/api/access/confirm-exit')
      .set(manager.headers)
      .send({ tipo_documento: 'pasaporte', numero_documento: 'A12345678' });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('EXIT_REGISTERED');
    expect(res.body.attendance?.exitedAt).toBeTruthy();
    expect((await getCapacityStatus()).currentOccupancy).toBe(Math.max(0, capacityBefore.currentOccupancy - 1));
  });

  it('CP-09: Salida por Carné de Extranjería sin ingreso previo activo deniega y no altera aforo', async () => {
    const manager = await getManagerAuth();
    await createSpecifiedClientWithMembership({
      firstName: 'Elena',
      lastName: 'Navarro Paz',
      tipoDocumento: 'carnet_extranjeria',
      numeroDocumento: '009876543',
      email: 'elena.navarro.cp06@example.com',
      phone: '987650107',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const capacityBefore = await getCapacityStatus();
    const res = await api
      .post('/api/access/confirm-exit')
      .set(manager.headers)
      .send({ tipo_documento: 'carnet_extranjeria', numero_documento: '009876543' });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('NO_OPEN_ENTRY');
    expect((await getCapacityStatus()).currentOccupancy).toBe(capacityBefore.currentOccupancy);
  });

  it('CP-10: Salida por Pasaporte sin ingreso previo activo deniega y no altera aforo', async () => {
    const manager = await getManagerAuth();
    await createSpecifiedClientWithMembership({
      firstName: 'Mateo',
      lastName: 'Salazar Ríos',
      tipoDocumento: 'pasaporte',
      numeroDocumento: 'B98765432',
      email: 'mateo.salazar.cp07@example.com',
      phone: '987650108',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const capacityBefore = await getCapacityStatus();
    const res = await api
      .post('/api/access/confirm-exit')
      .set(manager.headers)
      .send({ tipo_documento: 'pasaporte', numero_documento: 'B98765432' });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('NO_OPEN_ENTRY');
    expect((await getCapacityStatus()).currentOccupancy).toBe(capacityBefore.currentOccupancy);
  });

  it('CP-11: Carné de Extranjería no encontrado impide registrar salida', async () => {
    const manager = await getManagerAuth();
    await cleanupUserByDocument('carnet_extranjeria', '009999999');

    const res = await api
      .post('/api/access/confirm-exit')
      .set(manager.headers)
      .send({ tipo_documento: 'carnet_extranjeria', numero_documento: '009999999' });

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('USER_NOT_FOUND');
  });

  it('CP-12: Pasaporte no encontrado impide registrar salida', async () => {
    const manager = await getManagerAuth();
    await cleanupUserByDocument('pasaporte', 'Z99999999');

    const res = await api
      .post('/api/access/confirm-exit')
      .set(manager.headers)
      .send({ tipo_documento: 'pasaporte', numero_documento: 'Z99999999' });

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('USER_NOT_FOUND');
  });
});