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
    `SELECT id FROM users WHERE LOWER(TRIM(tipo_documento)) = LOWER(TRIM($1)) AND TRIM(numero_documento) = TRIM($2)`,
    [tipoDocumento, numeroDocumento]
  );
  for (const row of rows) {
    await pool.query('DELETE FROM attendances WHERE user_id = $1', [row.id]).catch(() => {});
    await pool.query('DELETE FROM client_facials WHERE user_id = $1', [row.id]).catch(() => {});
    await pool.query('DELETE FROM memberships WHERE user_id = $1', [row.id]).catch(() => {});
    await deleteTestUser(row.id);
  }
}

<<<<<<< HEAD
async function generateUnregisteredDocument(tipoDocumento, generateCandidate) {
  while (true) {
    const numeroDocumento = generateCandidate();
    const { rows } = await pool.query(
      'SELECT id FROM users WHERE tipo_documento = $1 AND numero_documento = $2 LIMIT 1',
      [tipoDocumento, numeroDocumento]
    );
    if (rows.length === 0) return numeroDocumento;
  }
=======
async function getReceptionistAuth(trackUser) {
  const email = 'recepcionista.hu016@example.com';
  const password = 'TestPassword123!';
  const docNum = '79002299';

  await cleanupUserByDocument('dni', docNum);

  const regRes = await api
    .post('/api/auth/register')
    .send({
      email,
      password,
      first_name: 'Carla',
      last_name: 'Ríos Vega',
      tipo_documento: 'dni',
      numero_documento: docNum,
      phone: '987654399',
      date_of_birth: '1997-04-10',
      acceptTerms: true,
    });

  if (regRes.status !== 201 || !regRes.body.user) {
    throw new Error(
      `No se pudo registrar la recepcionista de prueba: ${regRes.status} ${JSON.stringify(regRes.body)}`
    );
  }

  if (trackUser) trackUser(regRes.body.user);

  await pool.query(
    `UPDATE users SET role = 'RECEPTIONIST', is_active = true WHERE id = $1`,
    [regRes.body.user.id]
  );

  const loginRes = await api
    .post('/api/auth/login')
    .send({ email, password });

  if (loginRes.status !== 200 || !loginRes.body.access_token) {
    throw new Error(
      `No se pudo autenticar la recepcionista de prueba: ${loginRes.status} ${JSON.stringify(loginRes.body)}`
    );
  }

  return {
    user: loginRes.body.user,
    token: loginRes.body.access_token,
    headers: { Authorization: `Bearer ${loginRes.body.access_token}` },
  };
>>>>>>> origin/main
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
      `No se pudo crear cliente de prueba (${tipoDocumento} ${numeroDocumento}): ${regRes.status} ${JSON.stringify(regRes.body)}`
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

describe('HU-016 - Registrar salida del gimnasio (CP-01 a CP-12)', () => {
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

<<<<<<< HEAD
  it('CP-01: Salida válida por DNI', async () => {
    const manager = await getManagerAuth();
=======
  it('CP-01: Salida válida por DNI cierra visita activa y reduce aforo en 1', async () => {
    const receptionist = await getReceptionistAuth((u) => createdUsers.push(u));
>>>>>>> origin/main
    const { user, membershipId } = await createSpecifiedClientWithMembership({
      firstName: 'Diego',
      lastName: 'Ramos Soto',
      tipoDocumento: 'dni',
      numeroDocumento: '40112233',
      email: 'diego.ramos.cp01@example.com',
      phone: '987650101',
      planName: 'Plan Mensual CP01',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const attId = newId('att');
    await insertAttendance({
      id: attId,
      userId: user.id,
      membershipId,
      registeredBy: receptionist.user?.id || null,
      entryMethod: 'acceso_manual',
    });
    createdAttendanceIds.push(attId);

    const capacityBefore = await getCapacityStatus();
    const res = await api
      .post('/api/access/confirm-exit')
      .set(receptionist.headers)
      .send({
        tipo_documento: 'dni',
        numero_documento: '40112233',
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.status).toBe('EXIT_REGISTERED');
    expect(res.body.message).toMatch(/salida registrada/i);
    expect(res.body.client?.id).toBe(user.id);
    expect(res.body.client?.fullName).toBe('Diego Ramos Soto');
    expect(res.body.client?.tipo_documento).toBe('dni');
    expect(res.body.client?.numero_documento).toBe('40112233');
    expect(res.body.attendance?.id).toBe(attId);
    expect(res.body.attendance?.exitMethod).toBe('acceso_manual');
    expect(res.body.attendance?.exitedAt).toBeTruthy();

    const updated = await findAttendanceById(attId);
    expect(updated?.exited_at).toBeTruthy();

    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(Math.max(0, capacityBefore.currentOccupancy - 1));

    const duplicateExit = await api
      .post('/api/access/confirm-exit')
      .set(manager.headers)
      .send({ tipo_documento: 'dni', numero_documento: '40112233' });
    expect(duplicateExit.status).toBe(409);
    expect(duplicateExit.body.error).toBeTruthy();
    const capacityAfterDuplicate = await getCapacityStatus();
    expect(capacityAfterDuplicate.currentOccupancy).toBe(capacityAfter.currentOccupancy);
  });

<<<<<<< HEAD
  it('CP-02: Salida válida por Carné de Extranjería', async () => {
    const manager = await getManagerAuth();
=======
  it('CP-02: Salida válida por Carné de Extranjería cierra visita activa y reduce aforo en 1', async () => {
    const receptionist = await getReceptionistAuth((u) => createdUsers.push(u));
>>>>>>> origin/main
    const { user, membershipId } = await createSpecifiedClientWithMembership({
      firstName: 'Sofía',
      lastName: 'Mendoza Gil',
      tipoDocumento: 'carnet_extranjeria',
      numeroDocumento: '001234567',
      email: 'sofia.mendoza.cp02@example.com',
      phone: '987650105',
      planName: 'Plan Mensual CP02',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const attId = newId('att');
    await insertAttendance({
      id: attId,
      userId: user.id,
      membershipId,
<<<<<<< HEAD
      registeredBy: manager.user?.id || null,
=======
      registeredBy: receptionist.user?.id || null,
>>>>>>> origin/main
      entryMethod: 'acceso_manual',
    });
    createdAttendanceIds.push(attId);

    const capacityBefore = await getCapacityStatus();
    const res = await api
      .post('/api/access/confirm-exit')
<<<<<<< HEAD
      .set(manager.headers)
=======
      .set(receptionist.headers)
>>>>>>> origin/main
      .send({
        tipo_documento: 'carnet_extranjeria',
        numero_documento: '001234567',
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.status).toBe('EXIT_REGISTERED');
<<<<<<< HEAD
    expect(res.body.message).toMatch(/salida registrada/i);
    expect(res.body.client?.id).toBe(user.id);
    expect(res.body.client?.fullName).toBe('Sofía Mendoza Gil');
    expect(res.body.client?.tipo_documento).toBe('carnet_extranjeria');
    expect(res.body.client?.numero_documento).toBe('001234567');
    expect(res.body.attendance?.id).toBe(attId);
    expect(res.body.attendance?.exitMethod).toBe('acceso_manual');
=======
    expect(res.body.message).toBeTruthy();
    expect(res.body.client?.id).toBe(user.id);
    expect(res.body.attendance?.id).toBe(attId);
>>>>>>> origin/main
    expect(res.body.attendance?.exitedAt).toBeTruthy();

    const updated = await findAttendanceById(attId);
    expect(updated?.exited_at).toBeTruthy();
<<<<<<< HEAD
=======

>>>>>>> origin/main
    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(Math.max(0, capacityBefore.currentOccupancy - 1));
  });

<<<<<<< HEAD
  it('CP-03: Salida válida por Pasaporte', async () => {
    const manager = await getManagerAuth();
=======
  it('CP-03: Salida válida por Pasaporte cierra visita activa y reduce aforo en 1', async () => {
    const receptionist = await getReceptionistAuth((u) => createdUsers.push(u));
>>>>>>> origin/main
    const { user, membershipId } = await createSpecifiedClientWithMembership({
      firstName: 'Lucas',
      lastName: 'Paz Ríos',
      tipoDocumento: 'pasaporte',
      numeroDocumento: 'A12345678',
      email: 'lucas.paz.cp03@example.com',
      phone: '987650106',
      planName: 'Plan Mensual CP03',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const attId = newId('att');
    await insertAttendance({
      id: attId,
      userId: user.id,
      membershipId,
<<<<<<< HEAD
      registeredBy: manager.user?.id || null,
=======
      registeredBy: receptionist.user?.id || null,
>>>>>>> origin/main
      entryMethod: 'acceso_manual',
    });
    createdAttendanceIds.push(attId);

    const capacityBefore = await getCapacityStatus();
    const res = await api
      .post('/api/access/confirm-exit')
<<<<<<< HEAD
      .set(manager.headers)
=======
      .set(receptionist.headers)
>>>>>>> origin/main
      .send({
        tipo_documento: 'pasaporte',
        numero_documento: 'A12345678',
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.status).toBe('EXIT_REGISTERED');
<<<<<<< HEAD
    expect(res.body.message).toMatch(/salida registrada/i);
    expect(res.body.client?.id).toBe(user.id);
    expect(res.body.client?.fullName).toBe('Lucas Paz Ríos');
    expect(res.body.client?.tipo_documento).toBe('pasaporte');
    expect(res.body.client?.numero_documento).toBe('A12345678');
    expect(res.body.attendance?.id).toBe(attId);
    expect(res.body.attendance?.exitMethod).toBe('acceso_manual');
=======
    expect(res.body.message).toBeTruthy();
    expect(res.body.client?.id).toBe(user.id);
    expect(res.body.attendance?.id).toBe(attId);
>>>>>>> origin/main
    expect(res.body.attendance?.exitedAt).toBeTruthy();

    const updated = await findAttendanceById(attId);
    expect(updated?.exited_at).toBeTruthy();
<<<<<<< HEAD
=======

>>>>>>> origin/main
    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(Math.max(0, capacityBefore.currentOccupancy - 1));
  });

<<<<<<< HEAD
  it('CP-04: Salida válida por reconocimiento facial', async () => {
    const manager = await getManagerAuth();
=======
  it('CP-04: Salida válida por reconocimiento facial identifica cliente y reduce aforo en 1', async () => {
    const receptionist = await getReceptionistAuth((u) => createdUsers.push(u));
>>>>>>> origin/main
    const { user, membershipId } = await createSpecifiedClientWithMembership({
      firstName: 'Valeria',
      lastName: 'Nuñez Paz',
      tipoDocumento: 'dni',
      numeroDocumento: '40223344',
      email: 'valeria.nunez.cp04@example.com',
      phone: '987650102',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const faceEmbedding = makeNormalizedEmbedding(404);
    const regFace = await api
      .post('/api/access/register-face')
      .set(receptionist.headers)
      .send({ userId: user.id, embedding: faceEmbedding });
    expect(regFace.status).toBe(200);

    const attId = newId('att');
    await insertAttendance({
      id: attId,
      userId: user.id,
      membershipId,
      registeredBy: receptionist.user?.id || null,
      entryMethod: 'facial',
    });
    createdAttendanceIds.push(attId);

    const identifyRes = await api
      .post('/api/access/identify-face')
      .set(receptionist.headers)
      .send({ faceEmbedding });
    expect(identifyRes.status).toBe(200);
    expect(identifyRes.body.client?.id).toBe(user.id);

    const capacityBefore = await getCapacityStatus();
    const exitRes = await api
      .post('/api/access/confirm-exit')
      .set(receptionist.headers)
      .send({ userId: identifyRes.body.client.id });

    expect(exitRes.status).toBe(200);
    expect(exitRes.body.success).toBe(true);
    expect(exitRes.body.status).toBe('EXIT_REGISTERED');
    expect(exitRes.body.message).toBeTruthy();
    expect(exitRes.body.attendance?.exitedAt).toBeTruthy();

    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(Math.max(0, capacityBefore.currentOccupancy - 1));
  });

<<<<<<< HEAD
  it('CP-05: Salida por DNI sin ingreso previo activo', async () => {
    const manager = await getManagerAuth();
=======
  it('CP-05: Salida por DNI sin ingreso previo activo deniega y no altera aforo', async () => {
    const receptionist = await getReceptionistAuth((u) => createdUsers.push(u));
>>>>>>> origin/main
    await createSpecifiedClientWithMembership({
      firstName: 'Marco',
      lastName: 'Silva Vera',
      tipoDocumento: 'dni',
      numeroDocumento: '40334455',
      email: 'marco.silva.cp05@example.com',
      phone: '987650103',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const capacityBefore = await getCapacityStatus();
    const res = await api
      .post('/api/access/confirm-exit')
      .set(receptionist.headers)
      .send({
        tipo_documento: 'dni',
        numero_documento: '40334455',
      });

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
    expect(res.body.code).toBe('NO_OPEN_ENTRY');
    expect(res.body.error).toMatch(/no existe un ingreso previo sin salida registrada/i);

    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(capacityBefore.currentOccupancy);
  });

<<<<<<< HEAD
  it('CP-06: Salida por Carné de Extranjería sin ingreso previo activo', async () => {
    const manager = await getManagerAuth();
    const { user } = await createSpecifiedClientWithMembership({
=======
  it('CP-06: Salida por Carné de Extranjería sin ingreso previo activo deniega y no altera aforo', async () => {
    const receptionist = await getReceptionistAuth((u) => createdUsers.push(u));
    await createSpecifiedClientWithMembership({
>>>>>>> origin/main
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
<<<<<<< HEAD
      .set(manager.headers)
=======
      .set(receptionist.headers)
>>>>>>> origin/main
      .send({
        tipo_documento: 'carnet_extranjeria',
        numero_documento: '009876543',
      });

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
    expect(res.body.code).toBe('NO_OPEN_ENTRY');
<<<<<<< HEAD
    expect(res.body.client?.id).toBe(user.id);
    expect(res.body.error).toMatch(/no existe un ingreso previo sin salida registrada/i);
=======
    expect(res.body.error).toBeTruthy();
>>>>>>> origin/main

    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(capacityBefore.currentOccupancy);
  });

<<<<<<< HEAD
  it('CP-07: Salida por Pasaporte sin ingreso previo activo', async () => {
    const manager = await getManagerAuth();
    const { user } = await createSpecifiedClientWithMembership({
=======
  it('CP-07: Salida por Pasaporte sin ingreso previo activo deniega y no altera aforo', async () => {
    const receptionist = await getReceptionistAuth((u) => createdUsers.push(u));
    await createSpecifiedClientWithMembership({
>>>>>>> origin/main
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
<<<<<<< HEAD
      .set(manager.headers)
=======
      .set(receptionist.headers)
>>>>>>> origin/main
      .send({
        tipo_documento: 'pasaporte',
        numero_documento: 'B98765432',
      });

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
    expect(res.body.code).toBe('NO_OPEN_ENTRY');
<<<<<<< HEAD
    expect(res.body.client?.id).toBe(user.id);
    expect(res.body.error).toMatch(/no existe un ingreso previo sin salida registrada/i);
=======
    expect(res.body.error).toBeTruthy();
>>>>>>> origin/main

    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(capacityBefore.currentOccupancy);
  });

<<<<<<< HEAD
  it('CP-08: Salida por reconocimiento facial sin ingreso previo activo', async () => {
    const manager = await getManagerAuth();
=======
  it('CP-08: Salida por reconocimiento facial sin ingreso previo activo deniega y no altera aforo', async () => {
    const receptionist = await getReceptionistAuth((u) => createdUsers.push(u));
>>>>>>> origin/main
    const { user } = await createSpecifiedClientWithMembership({
      firstName: 'Lucía',
      lastName: 'Vega Díaz',
      tipoDocumento: 'dni',
      numeroDocumento: '40445566',
      email: 'lucia.vega.cp08@example.com',
      phone: '987650104',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const faceEmbedding = makeNormalizedEmbedding(414);
    const regFace = await api
      .post('/api/access/register-face')
      .set(receptionist.headers)
      .send({ userId: user.id, embedding: faceEmbedding });
    expect(regFace.status).toBe(200);

    const identifyRes = await api
      .post('/api/access/identify-face')
      .set(receptionist.headers)
      .send({ faceEmbedding });
    expect(identifyRes.status).toBe(200);
    expect(identifyRes.body.client?.id).toBe(user.id);

    const capacityBefore = await getCapacityStatus();
    const exitRes = await api
      .post('/api/access/confirm-exit')
      .set(receptionist.headers)
      .send({ userId: identifyRes.body.client.id });

    expect(exitRes.status).toBe(409);
    expect(exitRes.body.success).toBe(false);
    expect(exitRes.body.code).toBe('NO_OPEN_ENTRY');
    expect(exitRes.body.error).toMatch(/no existe un ingreso previo sin salida registrada/i);

    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(capacityBefore.currentOccupancy);
  });

<<<<<<< HEAD
  it('CP-09: DNI no encontrado', async () => {
    const manager = await getManagerAuth();
    const numeroDocumento = await generateUnregisteredDocument(
      'dni',
      () => String(10000000 + Math.floor(Math.random() * 90000000))
    );
    const capacityBefore = await getCapacityStatus();

    const missingCredentials = await api
      .post('/api/access/confirm-exit')
      .set(manager.headers)
      .send({});
    expect(missingCredentials.status).toBe(400);
    expect(missingCredentials.body.code).toBe('MISSING_CREDENTIALS');
=======
  it('CP-09: DNI no encontrado impide registrar salida y muestra mensaje', async () => {
    const receptionist = await getReceptionistAuth((u) => createdUsers.push(u));
    await cleanupUserByDocument('dni', '99999999');
>>>>>>> origin/main

    const capacityBefore = await getCapacityStatus();
    const notFoundRes = await api
      .post('/api/access/confirm-exit')
<<<<<<< HEAD
      .set(manager.headers)
      .send({ tipo_documento: 'dni', numero_documento: numeroDocumento });
=======
      .set(receptionist.headers)
      .send({ tipo_documento: 'dni', numero_documento: '99999999' });
>>>>>>> origin/main

    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.body.success).toBe(false);
    expect(notFoundRes.body.code).toBe('USER_NOT_FOUND');
<<<<<<< HEAD
    expect(notFoundRes.body.error).toMatch(/no se encontró ningún usuario/i);
=======
    expect(notFoundRes.body.error).toBeTruthy();
>>>>>>> origin/main

    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(capacityBefore.currentOccupancy);
  });

<<<<<<< HEAD
  it('CP-10: Carné de Extranjería no encontrado', async () => {
    const manager = await getManagerAuth();
    const numeroDocumento = await generateUnregisteredDocument(
      'carnet_extranjeria',
      () => `00${String(1000000 + Math.floor(Math.random() * 9000000))}`
    );
    const capacityBefore = await getCapacityStatus();
    const res = await api
      .post('/api/access/confirm-exit')
      .set(manager.headers)
      .send({
        tipo_documento: 'carnet_extranjeria',
        numero_documento: numeroDocumento,
      });

    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
    expect(res.body.code).toBe('USER_NOT_FOUND');
    expect(res.body.error).toMatch(/no se encontró ningún usuario/i);
=======
  it('CP-10: Carné de Extranjería no encontrado impide registrar salida y muestra mensaje', async () => {
    const receptionist = await getReceptionistAuth((u) => createdUsers.push(u));
    await cleanupUserByDocument('carnet_extranjeria', '009999999');

    const capacityBefore = await getCapacityStatus();
    const notFoundRes = await api
      .post('/api/access/confirm-exit')
      .set(receptionist.headers)
      .send({ tipo_documento: 'carnet_extranjeria', numero_documento: '009999999' });

    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.body.success).toBe(false);
    expect(notFoundRes.body.code).toBe('USER_NOT_FOUND');
    expect(notFoundRes.body.error).toBeTruthy();
>>>>>>> origin/main

    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(capacityBefore.currentOccupancy);
  });

<<<<<<< HEAD
  it('CP-11: Pasaporte no encontrado', async () => {
    const manager = await getManagerAuth();
    const numeroDocumento = await generateUnregisteredDocument(
      'pasaporte',
      () => `Z${Math.random().toString(36).slice(2, 10).toUpperCase()}`
    );
    const capacityBefore = await getCapacityStatus();
    const res = await api
      .post('/api/access/confirm-exit')
      .set(manager.headers)
      .send({
        tipo_documento: 'pasaporte',
        numero_documento: numeroDocumento,
      });

    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
    expect(res.body.code).toBe('USER_NOT_FOUND');
    expect(res.body.error).toMatch(/no se encontró ningún usuario/i);
=======
  it('CP-11: Pasaporte no encontrado impide registrar salida y muestra mensaje', async () => {
    const receptionist = await getReceptionistAuth((u) => createdUsers.push(u));
    await cleanupUserByDocument('pasaporte', 'Z99999999');

    const capacityBefore = await getCapacityStatus();
    const notFoundRes = await api
      .post('/api/access/confirm-exit')
      .set(receptionist.headers)
      .send({ tipo_documento: 'pasaporte', numero_documento: 'Z99999999' });

    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.body.success).toBe(false);
    expect(notFoundRes.body.code).toBe('USER_NOT_FOUND');
    expect(notFoundRes.body.error).toBeTruthy();
>>>>>>> origin/main

    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(capacityBefore.currentOccupancy);
  });

<<<<<<< HEAD
  it('CP-12: Rostro no reconocido', async () => {
    const manager = await getManagerAuth();
=======
  it('CP-12: Rostro no reconocido rechaza la salida, muestra mensaje y mantiene el aforo intacto', async () => {
    const receptionist = await getReceptionistAuth((u) => createdUsers.push(u));
>>>>>>> origin/main
    const { user } = await createSpecifiedClientWithMembership({
      firstName: 'Lucía',
      lastName: 'Vega Díaz',
      tipoDocumento: 'dni',
      numeroDocumento: '40445566',
      email: 'lucia.vega.cp12@example.com',
      phone: '987650104',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const registeredEmbedding = makeNormalizedEmbedding(505);
    const regFace = await api
      .post('/api/access/register-face')
      .set(receptionist.headers)
      .send({ userId: user.id, embedding: registeredEmbedding });
    expect(regFace.status).toBe(200);

    const unknownEmbedding = makeEmbeddingWithSimilarity(registeredEmbedding, 0.25);
    const capacityBefore = await getCapacityStatus();

    const idRes = await api
      .post('/api/access/identify-face')
      .set(receptionist.headers)
      .send({ faceEmbedding: unknownEmbedding });

    expect(idRes.status).toBe(404);
    expect(idRes.body.success).toBe(false);
    expect(idRes.body.error).toMatch(/persona no identificada/i);

    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(capacityBefore.currentOccupancy);
  });
});