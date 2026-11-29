import { afterAll, afterEach, describe, expect, it } from 'vitest';
import {
    getTodayAttendanceStats,
    insertAttendance,
    registerExitOnAttendance,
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
    createTestClientUser,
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

async function ensurePlanId(trackPlan) {
  const planCols = await getTableColumns('plans');
  const activeFilter = planCols.has('is_active') ? 'WHERE is_active = true' : '';
  const { rows } = await pool.query(`SELECT id FROM plans ${activeFilter} LIMIT 1`);
  if (rows[0]?.id) return rows[0].id;

  const planId = newId('pln');
  const cols = ['id'];
  const vals = [planId];

  if (planCols.has('name')) {
    cols.push('name');
    vals.push(`Plan Test ${planId}`);
  }
  if (planCols.has('price')) {
    cols.push('price');
    vals.push(50);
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
  return planId;
}

async function grantActiveMembership(userId, trackMembership, trackPlan) {
  const planId = await ensurePlanId(trackPlan);
  const membershipId = newId('mem');
  await insertMembership({
    id: membershipId,
    userId,
    planId,
    durationDays: 30,
  });
  trackMembership(membershipId);
  return membershipId;
}

describe('HU-014 - Validar ingreso al gimnasio (CP-01 a CP-07)', () => {
  const createdUsers = [];
  const createdMemberships = [];
  const createdPlans = [];
  const createdAttendanceIds = [];
  let originalMaxCapacity = null;

  afterEach(async () => {
    while (createdAttendanceIds.length > 0) {
      await pool.query('DELETE FROM attendances WHERE id = $1', [createdAttendanceIds.pop()]).catch(() => {});
    }
    for (const user of createdUsers) {
      await pool.query('DELETE FROM attendances WHERE user_id = $1', [user.id]).catch(() => {});
      await pool.query('DELETE FROM client_facials WHERE user_id = $1', [user.id]).catch(() => {});
    }
    while (createdMemberships.length > 0) {
      await deleteMembershipById(createdMemberships.pop()).catch(() => {});
    }
    while (createdUsers.length > 0) {
      await deleteTestUser(createdUsers.pop());
    }
    while (createdPlans.length > 0) {
      await pool.query('DELETE FROM plans WHERE id = $1', [createdPlans.pop()]).catch(() => {});
    }
    if (originalMaxCapacity !== null) {
      await updateMaxCapacity(originalMaxCapacity).catch(() => {});
      originalMaxCapacity = null;
    }
  });

  afterAll(async () => {
    await closeDb();
  });

  it('CP-01: Ingreso válido por documento autoriza acceso, registra asistencia y actualiza aforo', async () => {
    const manager = await getManagerAuth();
    const client = await createTestClientUser();
    createdUsers.push(client.user);

    await grantActiveMembership(
      client.user.id,
      (id) => createdMemberships.push(id),
      (id) => createdPlans.push(id)
    );

    const statsBefore = await getTodayAttendanceStats();
    const capacityBefore = await getCapacityStatus();

    const res = await api
      .post('/api/access/validate')
      .set(manager.headers)
      .send({
        tipo_documento: client.tipo_documento,
        numero_documento: client.numero_documento,
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.status).toBe('GRANTED');
    expect(res.body.attendance?.entryMethod).toBe('acceso_manual');
    if (res.body.attendance?.id) {
      createdAttendanceIds.push(res.body.attendance.id);
    }

    const statsAfter = await getTodayAttendanceStats();
    expect(statsAfter.total_visits).toBe(statsBefore.total_visits + 1);

    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(capacityBefore.currentOccupancy + 1);
  });

  it('CP-02: Ingreso válido por reconocimiento facial identifica cliente y registra asistencia', async () => {
    const manager = await getManagerAuth();
    const client = await createTestClientUser();
    createdUsers.push(client.user);

    await grantActiveMembership(
      client.user.id,
      (id) => createdMemberships.push(id),
      (id) => createdPlans.push(id)
    );

    const faceEmbedding = makeNormalizedEmbedding(202);
    const regFace = await api
      .post('/api/access/register-face')
      .set(manager.headers)
      .send({ userId: client.user.id, embedding: faceEmbedding });
    expect(regFace.status).toBe(200);

    const capacityBefore = await getCapacityStatus();
    const res = await api
      .post('/api/access/validate')
      .set(manager.headers)
      .send({ faceEmbedding });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.status).toBe('GRANTED');
    expect(res.body.client?.id).toBe(client.user.id);
    expect(res.body.attendance?.entryMethod).toBe('facial');
    if (res.body.attendance?.id) {
      createdAttendanceIds.push(res.body.attendance.id);
    }

    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(capacityBefore.currentOccupancy + 1);
  });

  it('CP-03: Documento vacío o sin cliente asociado no permite el acceso y muestra mensaje', async () => {
    const manager = await getManagerAuth();

    const parsedEmpty = validateAccessSchema.safeParse({
      tipo_documento: 'dni',
      numero_documento: '',
    });
    expect(parsedEmpty.success).toBe(false);

    const emptyDocRes = await api
      .post('/api/access/validate')
      .set(manager.headers)
      .send({ tipo_documento: 'dni', numero_documento: '' });
    expect(emptyDocRes.status).toBe(400);

    const unknownDocRes = await api
      .post('/api/access/validate')
      .set(manager.headers)
      .send({ tipo_documento: 'dni', numero_documento: '12345678' });
    expect(unknownDocRes.status).toBe(404);
    expect(unknownDocRes.body.success).toBe(false);
    expect(unknownDocRes.body.code).toBe('USER_NOT_FOUND');
    expect(unknownDocRes.body.error).toBeTruthy();
  });

  it('CP-04: Cliente sin membresía vigente o vencida es denegado sin registrar asistencia', async () => {
    const manager = await getManagerAuth();
    const client = await createTestClientUser();
    createdUsers.push(client.user);

    const statsBefore = await getTodayAttendanceStats();
    const res = await api
      .post('/api/access/validate')
      .set(manager.headers)
      .send({
        tipo_documento: client.tipo_documento,
        numero_documento: client.numero_documento,
      });

    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
    expect(res.body.status).toBe('DENIED');
    expect(res.body.code).toBe('NO_ACTIVE_MEMBERSHIP');

    const statsAfter = await getTodayAttendanceStats();
    expect(statsAfter.total_visits).toBe(statsBefore.total_visits);
  });

  it('CP-05: Rostro no registrado o no coincidente deniega el acceso con mensaje', async () => {
    const manager = await getManagerAuth();
    const client = await createTestClientUser();
    createdUsers.push(client.user);

    await grantActiveMembership(
      client.user.id,
      (id) => createdMemberships.push(id),
      (id) => createdPlans.push(id)
    );

    const registeredEmbedding = makeNormalizedEmbedding(303);
    const regRes = await api
      .post('/api/access/register-face')
      .set(manager.headers)
      .send({ userId: client.user.id, embedding: registeredEmbedding });
    expect(regRes.status).toBe(200);

    const nonMatchingEmbedding = makeEmbeddingWithSimilarity(registeredEmbedding, 0.3);
    const validateRes = await api
      .post('/api/access/validate')
      .set(manager.headers)
      .send({ faceEmbedding: nonMatchingEmbedding });

    expect(validateRes.status).toBe(404);
    expect(validateRes.body.success).toBe(false);
    expect(validateRes.body.code).toBe('FACE_NOT_RECOGNIZED');
    expect(validateRes.body.error).toBeTruthy();
  });

  it('CP-06: Gimnasio con aforo completo deniega el ingreso por CAPACITY_REACHED y mantiene el aforo', async () => {
    const manager = await getManagerAuth();
    const occupantClient = await createTestClientUser();
    const incomingClient = await createTestClientUser();
    createdUsers.push(occupantClient.user, incomingClient.user);

    const occupantMembershipId = await grantActiveMembership(
      occupantClient.user.id,
      (id) => createdMemberships.push(id),
      (id) => createdPlans.push(id)
    );
    await grantActiveMembership(
      incomingClient.user.id,
      (id) => createdMemberships.push(id),
      (id) => createdPlans.push(id)
    );

    const openAttId = newId('att');
    await insertAttendance({
      id: openAttId,
      userId: occupantClient.user.id,
      membershipId: occupantMembershipId,
      registeredBy: manager.user?.id || null,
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
      .set(manager.headers)
      .send({
        tipo_documento: incomingClient.tipo_documento,
        numero_documento: incomingClient.numero_documento,
      });

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
    expect(res.body.status).toBe('DENIED');
    expect(res.body.code).toBe('CAPACITY_REACHED');

    const statsAfter = await getTodayAttendanceStats();
    expect(statsAfter.total_visits).toBe(statsBefore.total_visits);

    const capacityAfter = await getCapacityStatus();
    expect(capacityAfter.currentOccupancy).toBe(capacityBefore.currentOccupancy);
  });

  it('CP-07: Cliente con asistencia abierta sin salida registrada no puede ingresar nuevamente', async () => {
    const manager = await getManagerAuth();
    const client = await createTestClientUser();
    createdUsers.push(client.user);

    const membershipId = await grantActiveMembership(
      client.user.id,
      (id) => createdMemberships.push(id),
      (id) => createdPlans.push(id)
    );

    const openAttId = newId('att');
    await insertAttendance({
      id: openAttId,
      userId: client.user.id,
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
        tipo_documento: client.tipo_documento,
        numero_documento: client.numero_documento,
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

    await registerExitOnAttendance({
      attendanceId: openAttId,
      exitRegisteredBy: manager.user?.id || null,
      exitMethod: 'acceso_manual',
    });
  });
});