import { afterAll, afterEach, describe, expect, it } from 'vitest';
import {
  getTodayAttendanceStats,
  insertAttendance,
} from '../../../src/db/attendances.js';
import {
  getCapacityStatus,
  getMaxCapacity,
  updateMaxCapacity,
} from '../../../src/db/dashboard.js';
import { pool } from '../../../src/db/index.js';
import { deleteMembershipById, insertMembership } from '../../../src/db/memberships.js';
import { newId } from '../../../src/lib/id.js';
import { validateAccessSchema } from '../../../src/schemas/access.schema.js';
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

async function getReceptionistAuth(trackUser) {
  const email = 'recepcionista.hu014@example.com';
  const password = 'TestPassword123!';
  const docNum = '79001188';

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
      phone: '987654388',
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
}

async function cleanupTestEntities({
  users = [],
  memberships = [],
  plans = [],
  attendanceIds = [],
  maxCapacityToRestore = null,
}) {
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

  if (maxCapacityToRestore !== null) {
    await updateMaxCapacity(maxCapacityToRestore).catch(() => {});
  }
}

async function createSpecifiedClient({
  firstName,
  lastName,
  tipoDocumento = 'dni',
  numeroDocumento,
  email,
  phone = '987654321',
  dateOfBirth = '1995-05-12',
  trackUser,
}) {
  await cleanupUserByDocument(tipoDocumento, numeroDocumento);

  const res = await api
    .post('/api/auth/register')
    .send({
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

  if (res.status !== 201 || !res.body.user) {
    throw new Error(
      `No se pudo registrar el cliente de prueba (${tipoDocumento} ${numeroDocumento}): ${res.status} ${JSON.stringify(res.body)}`
    );
  }

  trackUser(res.body.user);
  return res.body.user;
}

async function createSpecifiedPlan({
  name,
  nivelClases,
  description = 'Acceso general a sala de máquinas y clases grupales',
  price = 80.0,
  durationDays = 30,
  trackPlan,
}) {
  const planCols = await getTableColumns('plans');
  const planId = newId('pln');
  const cols = ['id'];
  const vals = [planId];

  if (planCols.has('name')) {
    cols.push('name');
    vals.push(name || `Plan Mensual (${planId})`);
  }
  if (planCols.has('nivel_clases')) {
    cols.push('nivel_clases');
    vals.push(nivelClases || (await resolveValidNivelClases()));
  }
  if (planCols.has('description')) {
    cols.push('description');
    vals.push(description);
  }
  if (planCols.has('price')) {
    cols.push('price');
    vals.push(price);
  }
  if (planCols.has('duration_days')) {
    cols.push('duration_days');
    vals.push(durationDays);
  }
  if (planCols.has('is_active')) {
    cols.push('is_active');
    vals.push(true);
  }

  const placeholders = vals.map((_, i) => `$${i + 1}`).join(', ');
  await pool.query(`INSERT INTO plans (${cols.join(', ')}) VALUES (${placeholders})`, vals);
  trackPlan(planId);
  return planId;
}

async function createSpecifiedMembership({
  userId,
  planId,
  durationDays = 30,
  expired = false,
  trackMembership,
}) {
  const membershipId = newId('mem');

  if (!expired) {
    await insertMembership({
      id: membershipId,
      userId,
      planId,
      durationDays,
    });
  } else {
    await pool.query(
      `INSERT INTO memberships (id, user_id, plan_id, start_date, end_date, status)
       VALUES (
         $1, $2, $3,
         ((now() AT TIME ZONE 'America/Lima')::date - 35),
         ((now() AT TIME ZONE 'America/Lima')::date - 5),
         'EXPIRED'
       )`,
      [membershipId, userId, planId]
    );
  }

  trackMembership(membershipId);
  return membershipId;
}

<<<<<<< HEAD
async function createActiveClient({
  firstName,
  lastName,
  tipoDocumento,
  numeroDocumento,
  email,
  trackUser,
  trackPlan,
  trackMembership,
}) {
  const user = await createSpecifiedClient({
    firstName,
    lastName,
    tipoDocumento,
    numeroDocumento,
    email,
    trackUser,
  });
  const planId = await createSpecifiedPlan({
    description: 'Plan mensual activo',
    trackPlan,
  });
  const membershipId = await createSpecifiedMembership({
    userId: user.id,
    planId,
    trackMembership,
  });

  return { user, planId, membershipId };
}

=======
>>>>>>> origin/main
describe('HU-014 - Validar ingreso al gimnasio (CP-01 a CP-12)', () => {
  const createdUsers = [];
  const createdMemberships = [];
  const createdPlans = [];
  const createdAttendanceIds = [];
  let originalMaxCapacity = null;

  afterEach(async () => {
    const capToRestore = originalMaxCapacity;
    originalMaxCapacity = null;

    await cleanupTestEntities({
      attendanceIds: createdAttendanceIds.splice(0, createdAttendanceIds.length),
      users: createdUsers.splice(0, createdUsers.length),
      memberships: createdMemberships.splice(0, createdMemberships.length),
      plans: createdPlans.splice(0, createdPlans.length),
      maxCapacityToRestore: capToRestore,
    });
  });

  afterAll(async () => {
    const capToRestore = originalMaxCapacity;
    originalMaxCapacity = null;

    await cleanupTestEntities({
      attendanceIds: createdAttendanceIds.splice(0, createdAttendanceIds.length),
      users: createdUsers.splice(0, createdUsers.length),
      memberships: createdMemberships.splice(0, createdMemberships.length),
      plans: createdPlans.splice(0, createdPlans.length),
      maxCapacityToRestore: capToRestore,
    });
    await closeDb();
  });

<<<<<<< HEAD
  it('CP-01: Ingreso válido por DNI', async () => {
    const manager = await getManagerAuth();
=======
  it('CP-01: Ingreso válido por DNI autoriza acceso, registra asistencia y actualiza aforo', async () => {
    const receptionist = await getReceptionistAuth((u) => createdUsers.push(u));
>>>>>>> origin/main

    const user = await createSpecifiedClient({
      firstName: 'Luis',
      lastName: 'Rojas Díaz',
      tipoDocumento: 'dni',
      numeroDocumento: '70123456',
      email: 'luis.rojas.cp01@example.com',
      phone: '987654321',
      trackUser: (u) => createdUsers.push(u),
    });

    const planId = await createSpecifiedPlan({
      trackPlan: (id) => createdPlans.push(id),
    });

    const membershipId = await createSpecifiedMembership({
      userId: user.id,
      planId,
      trackMembership: (id) => createdMemberships.push(id),
    });

    const statsBefore = await getTodayAttendanceStats();
    const capacityBefore = await getCapacityStatus();

    const res = await api
      .post('/api/access/validate')
      .set(receptionist.headers)
      .send({
        tipo_documento: 'dni',
        numero_documento: '70123456',
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.status).toBe('GRANTED');
    expect(res.body.client?.id).toBe(user.id);
    expect(res.body.client?.numero_documento).toBe('70123456');
    expect(res.body.membership?.id).toBe(membershipId);
    expect(res.body.attendance?.id).toBeTruthy();
    expect(res.body.attendance?.entryMethod).toBe('acceso_manual');
    if (res.body.attendance?.id) {
      createdAttendanceIds.push(res.body.attendance.id);
    }

    const statsAfter = await getTodayAttendanceStats();
    expect(statsAfter.total_visits).toBe(statsBefore.total_visits + 1);

    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(capacityBefore.currentOccupancy + 1);
  });

<<<<<<< HEAD
  it('CP-02: Ingreso válido por Carné de Extranjería', async () => {
    const manager = await getManagerAuth();
    const { user, membershipId } = await createActiveClient({
      firstName: 'Sofía',
      lastName: 'Mendoza Gil',
      tipoDocumento: 'carnet_extranjeria',
      numeroDocumento: '001234567',
      email: 'sofia.mendoza.cp02@example.com',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const statsBefore = await getTodayAttendanceStats();
    const capacityBefore = await getCapacityStatus();
    const res = await api
      .post('/api/access/validate')
      .set(manager.headers)
      .send({
        tipo_documento: 'carnet_extranjeria',
        numero_documento: '001234567',
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.status).toBe('GRANTED');
    expect(res.body.client?.id).toBe(user.id);
    expect(res.body.client?.tipo_documento).toBe('carnet_extranjeria');
    expect(res.body.client?.numero_documento).toBe('001234567');
    expect(res.body.membership?.id).toBe(membershipId);
    expect(res.body.attendance?.id).toBeTruthy();
    expect(res.body.attendance?.entryMethod).toBe('acceso_manual');
    if (res.body.attendance?.id) {
      createdAttendanceIds.push(res.body.attendance.id);
    }

    const statsAfter = await getTodayAttendanceStats();
    expect(statsAfter.total_visits).toBe(statsBefore.total_visits + 1);
    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(capacityBefore.currentOccupancy + 1);
  });

  it('CP-03: Ingreso válido por Pasaporte', async () => {
    const manager = await getManagerAuth();
    const { user, membershipId } = await createActiveClient({
      firstName: 'Lucas',
      lastName: 'Paz Ríos',
      tipoDocumento: 'pasaporte',
      numeroDocumento: 'A12345678',
      email: 'lucas.paz.cp03@example.com',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const statsBefore = await getTodayAttendanceStats();
    const capacityBefore = await getCapacityStatus();
    const res = await api
      .post('/api/access/validate')
      .set(manager.headers)
      .send({
        tipo_documento: 'pasaporte',
        numero_documento: 'A12345678',
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.status).toBe('GRANTED');
    expect(res.body.client?.id).toBe(user.id);
    expect(res.body.client?.tipo_documento).toBe('pasaporte');
    expect(res.body.client?.numero_documento).toBe('A12345678');
    expect(res.body.membership?.id).toBe(membershipId);
    expect(res.body.attendance?.id).toBeTruthy();
    expect(res.body.attendance?.entryMethod).toBe('acceso_manual');
    if (res.body.attendance?.id) {
      createdAttendanceIds.push(res.body.attendance.id);
    }

    const statsAfter = await getTodayAttendanceStats();
    expect(statsAfter.total_visits).toBe(statsBefore.total_visits + 1);
    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(capacityBefore.currentOccupancy + 1);
  });

  it('CP-04: Ingreso válido por reconocimiento facial', async () => {
    const manager = await getManagerAuth();
=======
  it('CP-02: Ingreso válido por Carné de Extranjería autoriza acceso, registra asistencia y actualiza aforo', async () => {
    const receptionist = await getReceptionistAuth((u) => createdUsers.push(u));
>>>>>>> origin/main

    const user = await createSpecifiedClient({
      firstName: 'Sofía',
      lastName: 'Mendoza Gil',
      tipoDocumento: 'carnet_extranjeria',
      numeroDocumento: '001234567',
      email: 'sofia.mendoza.cp02@example.com',
      phone: '987654325',
      trackUser: (u) => createdUsers.push(u),
    });

    const planId = await createSpecifiedPlan({
      trackPlan: (id) => createdPlans.push(id),
    });

    const membershipId = await createSpecifiedMembership({
      userId: user.id,
      planId,
      trackMembership: (id) => createdMemberships.push(id),
    });

    const statsBefore = await getTodayAttendanceStats();
    const capacityBefore = await getCapacityStatus();

    const res = await api
      .post('/api/access/validate')
      .set(receptionist.headers)
      .send({
        tipo_documento: 'carnet_extranjeria',
        numero_documento: '001234567',
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.status).toBe('GRANTED');
    expect(res.body.client?.id).toBe(user.id);
    expect(res.body.client?.tipo_documento).toBe('carnet_extranjeria');
    expect(res.body.client?.numero_documento).toBe('001234567');
    expect(res.body.membership?.id).toBe(membershipId);
    expect(res.body.attendance?.entryMethod).toBe('acceso_manual');
    if (res.body.attendance?.id) {
      createdAttendanceIds.push(res.body.attendance.id);
    }

    const statsAfter = await getTodayAttendanceStats();
    expect(statsAfter.total_visits).toBe(statsBefore.total_visits + 1);

    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(capacityBefore.currentOccupancy + 1);
  });

  it('CP-03: Ingreso válido por Pasaporte autoriza acceso, registra asistencia y actualiza aforo', async () => {
    const receptionist = await getReceptionistAuth((u) => createdUsers.push(u));

    const user = await createSpecifiedClient({
      firstName: 'Lucas',
      lastName: 'Paz Ríos',
      tipoDocumento: 'pasaporte',
      numeroDocumento: 'A12345678',
      email: 'lucas.paz.cp03@example.com',
      phone: '987654326',
      trackUser: (u) => createdUsers.push(u),
    });

    const planId = await createSpecifiedPlan({
      trackPlan: (id) => createdPlans.push(id),
    });

    const membershipId = await createSpecifiedMembership({
      userId: user.id,
      planId,
      trackMembership: (id) => createdMemberships.push(id),
    });

    const statsBefore = await getTodayAttendanceStats();
    const capacityBefore = await getCapacityStatus();

    const res = await api
      .post('/api/access/validate')
      .set(receptionist.headers)
      .send({
        tipo_documento: 'pasaporte',
        numero_documento: 'A12345678',
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.status).toBe('GRANTED');
    expect(res.body.client?.id).toBe(user.id);
    expect(res.body.client?.tipo_documento).toBe('pasaporte');
    expect(res.body.client?.numero_documento).toBe('A12345678');
    expect(res.body.membership?.id).toBe(membershipId);
    expect(res.body.attendance?.entryMethod).toBe('acceso_manual');
    if (res.body.attendance?.id) {
      createdAttendanceIds.push(res.body.attendance.id);
    }

    const statsAfter = await getTodayAttendanceStats();
    expect(statsAfter.total_visits).toBe(statsBefore.total_visits + 1);

    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(capacityBefore.currentOccupancy + 1);
  });

  it('CP-04: Ingreso válido por reconocimiento facial identifica cliente y registra asistencia', async () => {
    const receptionist = await getReceptionistAuth((u) => createdUsers.push(u));

    const user = await createSpecifiedClient({
      firstName: 'Ana',
      lastName: 'Torres Vega',
      tipoDocumento: 'dni',
      numeroDocumento: '71234567',
      email: 'ana.torres.cp04@example.com',
      phone: '987654322',
      trackUser: (u) => createdUsers.push(u),
    });

    const planId = await createSpecifiedPlan({
      trackPlan: (id) => createdPlans.push(id),
    });

    const membershipId = await createSpecifiedMembership({
      userId: user.id,
      planId,
      trackMembership: (id) => createdMemberships.push(id),
    });

    const faceEmbedding = makeNormalizedEmbedding(202);
    const regFace = await api
      .post('/api/access/register-face')
      .set(receptionist.headers)
      .send({ userId: user.id, embedding: faceEmbedding });
    expect(regFace.status).toBe(200);

    const statsBefore = await getTodayAttendanceStats();
    const capacityBefore = await getCapacityStatus();
    const res = await api
      .post('/api/access/validate')
      .set(receptionist.headers)
      .send({ faceEmbedding });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.status).toBe('GRANTED');
    expect(res.body.client?.id).toBe(user.id);
    expect(res.body.membership?.id).toBe(membershipId);
    expect(res.body.attendance?.id).toBeTruthy();
    expect(res.body.attendance?.entryMethod).toBe('facial');
    if (res.body.attendance?.id) {
      createdAttendanceIds.push(res.body.attendance.id);
    }

    const statsAfter = await getTodayAttendanceStats();
    expect(statsAfter.total_visits).toBe(statsBefore.total_visits + 1);
    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(capacityBefore.currentOccupancy + 1);
  });

<<<<<<< HEAD
  it('CP-05: Documento sin cliente asociado', async () => {
    const manager = await getManagerAuth();
    let unknownDocument;
    do {
      unknownDocument = String(10000000 + Math.floor(Math.random() * 90000000));
      const { rows } = await pool.query(
        'SELECT id FROM users WHERE tipo_documento = $1 AND numero_documento = $2',
        ['dni', unknownDocument]
      );
      if (rows.length === 0) break;
    } while (true);
=======
  it('CP-05: Documento vacío o sin cliente asociado ("12345678") no permite el acceso y muestra mensaje', async () => {
    const receptionist = await getReceptionistAuth((u) => createdUsers.push(u));
    await cleanupUserByDocument('dni', '12345678');
>>>>>>> origin/main

    const parsedEmpty = validateAccessSchema.safeParse({
      tipo_documento: 'dni',
      numero_documento: '',
    });
    expect(parsedEmpty.success).toBe(false);

    const emptyDocRes = await api
      .post('/api/access/validate')
      .set(receptionist.headers)
      .send({ tipo_documento: 'dni', numero_documento: '' });
    expect(emptyDocRes.status).toBe(400);

    const unknownDocRes = await api
      .post('/api/access/validate')
<<<<<<< HEAD
      .set(manager.headers)
      .send({ tipo_documento: 'dni', numero_documento: unknownDocument });
=======
      .set(receptionist.headers)
      .send({ tipo_documento: 'dni', numero_documento: '12345678' });
>>>>>>> origin/main
    expect(unknownDocRes.status).toBe(404);
    expect(unknownDocRes.body.success).toBe(false);
    expect(unknownDocRes.body.code).toBe('USER_NOT_FOUND');
    expect(unknownDocRes.body.error).toMatch(/no se encontró ningún usuario/i);
  });

<<<<<<< HEAD
  it('CP-06: Cliente sin membresía vigente', async () => {
    const manager = await getManagerAuth();
=======
  it('CP-06: Cliente ("70123456") sin membresía vigente o vencida es denegado sin registrar asistencia', async () => {
    const receptionist = await getReceptionistAuth((u) => createdUsers.push(u));
>>>>>>> origin/main

    const user = await createSpecifiedClient({
      firstName: 'Luis',
      lastName: 'Rojas Díaz',
      tipoDocumento: 'dni',
      numeroDocumento: '70123456',
      email: 'luis.rojas.cp06@example.com',
      phone: '987654321',
      trackUser: (u) => createdUsers.push(u),
    });

    const planId = await createSpecifiedPlan({
      trackPlan: (id) => createdPlans.push(id),
    });

    await createSpecifiedMembership({
      userId: user.id,
      planId,
      expired: true,
      trackMembership: (id) => createdMemberships.push(id),
    });

    const statsBefore = await getTodayAttendanceStats();
    const res = await api
      .post('/api/access/validate')
      .set(receptionist.headers)
      .send({
        tipo_documento: 'dni',
        numero_documento: '70123456',
      });

    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
    expect(res.body.status).toBe('DENIED');
    expect(res.body.code).toBe('NO_ACTIVE_MEMBERSHIP');

    const statsAfter = await getTodayAttendanceStats();
    expect(statsAfter.total_visits).toBe(statsBefore.total_visits);
  });

<<<<<<< HEAD
  it('CP-07: Rostro no registrado o no coincidente', async () => {
    const manager = await getManagerAuth();
=======
  it('CP-07: Rostro no registrado o no coincidente deniega el acceso con mensaje', async () => {
    const receptionist = await getReceptionistAuth((u) => createdUsers.push(u));
>>>>>>> origin/main

    const user = await createSpecifiedClient({
      firstName: 'Ana',
      lastName: 'Torres Vega',
      tipoDocumento: 'dni',
      numeroDocumento: '71234567',
      email: 'ana.torres.cp07@example.com',
      phone: '987654322',
      trackUser: (u) => createdUsers.push(u),
    });

    const planId = await createSpecifiedPlan({
      trackPlan: (id) => createdPlans.push(id),
    });

    await createSpecifiedMembership({
      userId: user.id,
      planId,
      trackMembership: (id) => createdMemberships.push(id),
    });

    const registeredEmbedding = makeNormalizedEmbedding(303);
    const regRes = await api
      .post('/api/access/register-face')
      .set(receptionist.headers)
      .send({ userId: user.id, embedding: registeredEmbedding });
    expect(regRes.status).toBe(200);

    const nonMatchingEmbedding = makeEmbeddingWithSimilarity(registeredEmbedding, 0.3);
    const validateRes = await api
      .post('/api/access/validate')
      .set(receptionist.headers)
      .send({ faceEmbedding: nonMatchingEmbedding });

    expect(validateRes.status).toBe(404);
    expect(validateRes.body.success).toBe(false);
    expect(validateRes.body.code).toBe('FACE_NOT_RECOGNIZED');
    expect(validateRes.body.error).toMatch(/rostro no reconocido/i);
  });

<<<<<<< HEAD
  it('CP-08: Gimnasio con aforo completo', async () => {
    const manager = await getManagerAuth();
=======
  it('CP-08: Gimnasio con aforo completo deniega el ingreso por CAPACITY_REACHED y mantiene el aforo', async () => {
    const receptionist = await getReceptionistAuth((u) => createdUsers.push(u));
>>>>>>> origin/main

    const occupantClient = await createSpecifiedClient({
      firstName: 'Carlos',
      lastName: 'Paredes Soto',
      tipoDocumento: 'dni',
      numeroDocumento: '72345678',
      email: 'carlos.paredes.cp08@example.com',
      phone: '987654323',
      trackUser: (u) => createdUsers.push(u),
    });

    const incomingClient = await createSpecifiedClient({
      firstName: 'Luis',
      lastName: 'Rojas Díaz',
      tipoDocumento: 'dni',
      numeroDocumento: '70123456',
      email: 'luis.rojas.cp08@example.com',
      phone: '987654321',
      trackUser: (u) => createdUsers.push(u),
    });

    const planId = await createSpecifiedPlan({
      trackPlan: (id) => createdPlans.push(id),
    });

    const occupantMembershipId = await createSpecifiedMembership({
      userId: occupantClient.id,
      planId,
      trackMembership: (id) => createdMemberships.push(id),
    });

    await createSpecifiedMembership({
      userId: incomingClient.id,
      planId,
      trackMembership: (id) => createdMemberships.push(id),
    });

    const openAttId = newId('att');
    await insertAttendance({
      id: openAttId,
      userId: occupantClient.id,
      membershipId: occupantMembershipId,
      registeredBy: receptionist.user?.id || null,
      entryMethod: 'acceso_manual',
    });
    createdAttendanceIds.push(openAttId);

    originalMaxCapacity = await getMaxCapacity();
    const occupancyNow = (await getCapacityStatus()).currentOccupancy;
    await updateMaxCapacity(Math.max(1, occupancyNow));

    const capacityBefore = await getCapacityStatus();
    expect(capacityBefore.isFull).toBe(true);

    const statsBefore = await getTodayAttendanceStats();
    const res = await api
      .post('/api/access/validate')
      .set(receptionist.headers)
      .send({
        tipo_documento: 'dni',
        numero_documento: '70123456',
      });

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
    expect(res.body.status).toBe('DENIED');
    expect(res.body.code).toBe('CAPACITY_REACHED');
    expect(res.body.error).toMatch(/aforo completo/i);

    const statsAfter = await getTodayAttendanceStats();
    expect(statsAfter.total_visits).toBe(statsBefore.total_visits);

    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(capacityBefore.currentOccupancy);
  });

<<<<<<< HEAD
  it('CP-09: Ingreso sin salida asociada por DNI', async () => {
    const manager = await getManagerAuth();
=======
  it('CP-09: Ingreso sin salida asociada por DNI deniega el nuevo ingreso', async () => {
    const receptionist = await getReceptionistAuth((u) => createdUsers.push(u));
>>>>>>> origin/main

    const user = await createSpecifiedClient({
      firstName: 'Luis',
      lastName: 'Rojas Díaz',
      tipoDocumento: 'dni',
      numeroDocumento: '70123456',
      email: 'luis.rojas.cp09@example.com',
      phone: '987654321',
      trackUser: (u) => createdUsers.push(u),
    });

    const planId = await createSpecifiedPlan({
      trackPlan: (id) => createdPlans.push(id),
    });

    const membershipId = await createSpecifiedMembership({
      userId: user.id,
      planId,
      trackMembership: (id) => createdMemberships.push(id),
    });

    const openAttId = newId('att');
    await insertAttendance({
      id: openAttId,
      userId: user.id,
      membershipId,
      registeredBy: receptionist.user?.id || null,
      entryMethod: 'acceso_manual',
    });
    createdAttendanceIds.push(openAttId);

    const statsBefore = await getTodayAttendanceStats();
    const capacityBefore = await getCapacityStatus();

    const res = await api
      .post('/api/access/validate')
      .set(receptionist.headers)
      .send({
        tipo_documento: 'dni',
        numero_documento: '70123456',
      });

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
    expect(res.body.status).toBe('DENIED');
    expect(res.body.code).toBe('ALREADY_INSIDE');
    expect(res.body.error).toMatch(/ingreso activo sin salida/i);

    const statsAfter = await getTodayAttendanceStats();
    expect(statsAfter.total_visits).toBe(statsBefore.total_visits);

    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(capacityBefore.currentOccupancy);
  });

  it('CP-10: Ingreso sin salida asociada por Carné de Extranjería deniega el nuevo ingreso', async () => {
    const receptionist = await getReceptionistAuth((u) => createdUsers.push(u));

    const user = await createSpecifiedClient({
      firstName: 'Sofía',
      lastName: 'Mendoza Gil',
      tipoDocumento: 'carnet_extranjeria',
      numeroDocumento: '001234567',
      email: 'sofia.mendoza.cp10@example.com',
      phone: '987654325',
      trackUser: (u) => createdUsers.push(u),
    });

    const planId = await createSpecifiedPlan({
      trackPlan: (id) => createdPlans.push(id),
    });

    const membershipId = await createSpecifiedMembership({
      userId: user.id,
      planId,
      trackMembership: (id) => createdMemberships.push(id),
    });

    const openAttId = newId('att');
    await insertAttendance({
      id: openAttId,
      userId: user.id,
      membershipId,
      registeredBy: receptionist.user?.id || null,
      entryMethod: 'acceso_manual',
    });
    createdAttendanceIds.push(openAttId);

    const statsBefore = await getTodayAttendanceStats();
    const capacityBefore = await getCapacityStatus();

    const res = await api
      .post('/api/access/validate')
      .set(receptionist.headers)
      .send({
        tipo_documento: 'carnet_extranjeria',
        numero_documento: '001234567',
      });

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
    expect(res.body.status).toBe('DENIED');
    expect(res.body.code).toBe('ALREADY_INSIDE');
    expect(res.body.error).toBeTruthy();

    const statsAfter = await getTodayAttendanceStats();
    expect(statsAfter.total_visits).toBe(statsBefore.total_visits);

    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(capacityBefore.currentOccupancy);
  });

  it('CP-11: Ingreso sin salida asociada por Pasaporte deniega el nuevo ingreso', async () => {
    const receptionist = await getReceptionistAuth((u) => createdUsers.push(u));

    const user = await createSpecifiedClient({
      firstName: 'Lucas',
      lastName: 'Paz Ríos',
      tipoDocumento: 'pasaporte',
      numeroDocumento: 'A12345678',
      email: 'lucas.paz.cp11@example.com',
      phone: '987654326',
      trackUser: (u) => createdUsers.push(u),
    });

    const planId = await createSpecifiedPlan({
      trackPlan: (id) => createdPlans.push(id),
    });

    const membershipId = await createSpecifiedMembership({
      userId: user.id,
      planId,
      trackMembership: (id) => createdMemberships.push(id),
    });

    const openAttId = newId('att');
    await insertAttendance({
      id: openAttId,
      userId: user.id,
      membershipId,
      registeredBy: receptionist.user?.id || null,
      entryMethod: 'acceso_manual',
    });
    createdAttendanceIds.push(openAttId);

    const statsBefore = await getTodayAttendanceStats();
    const capacityBefore = await getCapacityStatus();

    const res = await api
      .post('/api/access/validate')
      .set(receptionist.headers)
      .send({
        tipo_documento: 'pasaporte',
        numero_documento: 'A12345678',
      });

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
    expect(res.body.status).toBe('DENIED');
    expect(res.body.code).toBe('ALREADY_INSIDE');
    expect(res.body.error).toBeTruthy();

    const statsAfter = await getTodayAttendanceStats();
    expect(statsAfter.total_visits).toBe(statsBefore.total_visits);

    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(capacityBefore.currentOccupancy);
  });

  it('CP-12: Ingreso sin salida asociada por Reconocimiento Facial deniega el nuevo ingreso', async () => {
    const receptionist = await getReceptionistAuth((u) => createdUsers.push(u));

    const user = await createSpecifiedClient({
      firstName: 'Ana',
      lastName: 'Torres Vega',
      tipoDocumento: 'dni',
      numeroDocumento: '71234567',
      email: 'ana.torres.cp12@example.com',
      phone: '987654322',
      trackUser: (u) => createdUsers.push(u),
    });

    const planId = await createSpecifiedPlan({
      trackPlan: (id) => createdPlans.push(id),
    });

    const membershipId = await createSpecifiedMembership({
      userId: user.id,
      planId,
      trackMembership: (id) => createdMemberships.push(id),
    });

    const faceEmbedding = makeNormalizedEmbedding(404);
    const regFace = await api
      .post('/api/access/register-face')
      .set(receptionist.headers)
      .send({ userId: user.id, embedding: faceEmbedding });
    expect(regFace.status).toBe(200);

    const openAttId = newId('att');
    await insertAttendance({
      id: openAttId,
      userId: user.id,
      membershipId,
      registeredBy: receptionist.user?.id || null,
      entryMethod: 'facial',
    });
    createdAttendanceIds.push(openAttId);

    const statsBefore = await getTodayAttendanceStats();
    const capacityBefore = await getCapacityStatus();

    const res = await api
      .post('/api/access/validate')
      .set(receptionist.headers)
      .send({ faceEmbedding });

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
    expect(res.body.status).toBe('DENIED');
    expect(res.body.code).toBe('ALREADY_INSIDE');
    expect(res.body.error).toBeTruthy();

    const statsAfter = await getTodayAttendanceStats();
    expect(statsAfter.total_visits).toBe(statsBefore.total_visits);

    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(capacityBefore.currentOccupancy);
  });

  it('CP-10: Ingreso sin salida asociada por Carné de Extranjería', async () => {
    const manager = await getManagerAuth();
    const { user, membershipId } = await createActiveClient({
      firstName: 'Sofía',
      lastName: 'Mendoza Gil',
      tipoDocumento: 'carnet_extranjeria',
      numeroDocumento: '001234567',
      email: 'sofia.mendoza.cp10@example.com',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const openAttId = newId('att');
    await insertAttendance({
      id: openAttId,
      userId: user.id,
      membershipId,
      registeredBy: manager.user?.id || null,
      entryMethod: 'acceso_manual',
    });
    createdAttendanceIds.push(openAttId);

    const statsBefore = await getTodayAttendanceStats();
    const capacityBefore = await getCapacityStatus();
    const res = await api
      .post('/api/access/validate')
      .set(manager.headers)
      .send({
        tipo_documento: 'carnet_extranjeria',
        numero_documento: '001234567',
      });

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
    expect(res.body.status).toBe('DENIED');
    expect(res.body.code).toBe('ALREADY_INSIDE');
    expect(res.body.error).toMatch(/ingreso activo sin salida/i);

    const statsAfter = await getTodayAttendanceStats();
    expect(statsAfter.total_visits).toBe(statsBefore.total_visits);
    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(capacityBefore.currentOccupancy);
  });

  it('CP-11: Ingreso sin salida asociada por Pasaporte', async () => {
    const manager = await getManagerAuth();
    const { user, membershipId } = await createActiveClient({
      firstName: 'Lucas',
      lastName: 'Paz Ríos',
      tipoDocumento: 'pasaporte',
      numeroDocumento: 'A12345678',
      email: 'lucas.paz.cp11@example.com',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const openAttId = newId('att');
    await insertAttendance({
      id: openAttId,
      userId: user.id,
      membershipId,
      registeredBy: manager.user?.id || null,
      entryMethod: 'acceso_manual',
    });
    createdAttendanceIds.push(openAttId);

    const statsBefore = await getTodayAttendanceStats();
    const capacityBefore = await getCapacityStatus();
    const res = await api
      .post('/api/access/validate')
      .set(manager.headers)
      .send({
        tipo_documento: 'pasaporte',
        numero_documento: 'A12345678',
      });

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
    expect(res.body.status).toBe('DENIED');
    expect(res.body.code).toBe('ALREADY_INSIDE');
    expect(res.body.error).toMatch(/ingreso activo sin salida/i);

    const statsAfter = await getTodayAttendanceStats();
    expect(statsAfter.total_visits).toBe(statsBefore.total_visits);
    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(capacityBefore.currentOccupancy);
  });

  it('CP-12: Ingreso sin salida asociada por reconocimiento facial', async () => {
    const manager = await getManagerAuth();
    const { user, membershipId } = await createActiveClient({
      firstName: 'Ana',
      lastName: 'Torres Vega',
      tipoDocumento: 'dni',
      numeroDocumento: '71234567',
      email: 'ana.torres.cp12@example.com',
      trackUser: (u) => createdUsers.push(u),
      trackPlan: (id) => createdPlans.push(id),
      trackMembership: (id) => createdMemberships.push(id),
    });

    const faceEmbedding = makeNormalizedEmbedding(1212);
    const regFace = await api
      .post('/api/access/register-face')
      .set(manager.headers)
      .send({ userId: user.id, embedding: faceEmbedding });
    expect(regFace.status).toBe(200);

    const openAttId = newId('att');
    await insertAttendance({
      id: openAttId,
      userId: user.id,
      membershipId,
      registeredBy: manager.user?.id || null,
      entryMethod: 'facial',
    });
    createdAttendanceIds.push(openAttId);

    const statsBefore = await getTodayAttendanceStats();
    const capacityBefore = await getCapacityStatus();
    const res = await api
      .post('/api/access/validate')
      .set(manager.headers)
      .send({ faceEmbedding });

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
    expect(res.body.status).toBe('DENIED');
    expect(res.body.code).toBe('ALREADY_INSIDE');
    expect(res.body.error).toMatch(/ingreso activo sin salida/i);

    const statsAfter = await getTodayAttendanceStats();
    expect(statsAfter.total_visits).toBe(statsBefore.total_visits);
    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(capacityBefore.currentOccupancy);
  });
});