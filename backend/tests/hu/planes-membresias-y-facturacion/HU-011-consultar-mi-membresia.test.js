import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../../../src/db/index.js';
import {
  api,
  closeDb,
  createTestClientUser,
  deleteTestUser,
  getManagerAuth,
} from '../../helpers.js';

describe('HU-011 - Consultar mi membresía (CP-01 a CP-08)', () => {
  let manager;
  let client;
  let otherClient;
  const createdPlanIds = [];

  const createPlan = async ({ price = 90, duration_days = 30, nivel_clases = 'basicas' } = {}) => {
    const res = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: `Plan HU011 ${Date.now()}_${Math.floor(Math.random() * 1000)}`,
        description: 'Plan de prueba para consultar membresía',
        price,
        duration_days,
        nivel_clases,
        is_active: true,
      });
    expect(res.status).toBe(201);
    createdPlanIds.push(res.body.plan.id);
    return res.body.plan;
  };

  beforeAll(async () => {
    manager = await getManagerAuth();
    client = await createTestClientUser({
      first_name: 'Luis',
      last_name: 'Rojas Díaz',
      tipo_documento: 'dni',
      numero_documento: '70110001',
      phone: '987654321',
      date_of_birth: '1998-04-12',
      email: `luis.hu011.${Date.now()}@example.com`,
    });
    otherClient = await createTestClientUser({
      first_name: 'Ana',
      last_name: 'Torres Vega',
      tipo_documento: 'dni',
      numero_documento: '70110002',
      phone: '987654321',
      date_of_birth: '1998-04-12',
      email: `ana.hu011.${Date.now()}@example.com`,
    });
  });

  afterEach(async () => {
    for (const u of [client, otherClient]) {
      if (u?.user?.id) {
        await pool.query('DELETE FROM memberships WHERE user_id = $1', [u.user.id]);
      }
    }
  });

  afterAll(async () => {
    while (createdPlanIds.length > 0) {
      const planId = createdPlanIds.pop();
      await pool.query('DELETE FROM memberships WHERE plan_id = $1', [planId]);
      await pool.query('DELETE FROM plans WHERE id = $1', [planId]);
    }
    await deleteTestUser(client?.user?.id);
    await deleteTestUser(otherClient?.user?.id);
    await closeDb();
  });

  it('CP-01: Cliente sin membresías consulta GET /api/memberships/me y recibe lista vacía (200)', async () => {
    const res = await api.get('/api/memberships/me').set(client.headers);

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.memberships)).toBe(true);
    expect(res.body.memberships.length).toBe(0);
  });

  it('CP-02: Cliente con membresía activa consulta vigencia, plan y nivel de clases (200)', async () => {
    const plan = await createPlan({ price: 120, duration_days: 30, nivel_clases: 'todas' });

    const enrollRes = await api
      .post('/api/memberships')
      .set(manager.headers)
      .send({ user_id: client.user.id, plan_id: plan.id });
    expect(enrollRes.status).toBe(201);

    const res = await api.get('/api/memberships/me').set(client.headers);
    expect(res.status).toBe(200);
    expect(res.body.memberships.length).toBe(1);

    const mem = res.body.memberships[0];
    expect(mem.id).toBe(enrollRes.body.membership.id);
    expect(mem.status).toBe('ACTIVE');
    expect(mem.plan_name).toBe(plan.name);
    expect(mem.nivel_clases).toBe('todas');
    expect(mem.start_date).toBeTruthy();
    expect(mem.end_date).toBeTruthy();
  });

  it('CP-03: Al consultar GET /api/memberships/me, una membresía vencida pasa automáticamente a EXPIRED (200)', async () => {
    const plan = await createPlan({ price: 80, duration_days: 30 });

    const enrollRes = await api
      .post('/api/memberships')
      .set(manager.headers)
      .send({ user_id: client.user.id, plan_id: plan.id });
    expect(enrollRes.status).toBe(201);
    const memId = enrollRes.body.membership.id;

    await pool.query(
      "UPDATE memberships SET start_date = (now() AT TIME ZONE 'America/Lima')::date - 40, end_date = (now() AT TIME ZONE 'America/Lima')::date - 1 WHERE id = $1",
      [memId]
    );

    const res = await api.get('/api/memberships/me').set(client.headers);
    expect(res.status).toBe(200);
    const expired = res.body.memberships.find((m) => m.id === memId);
    expect(expired).toBeDefined();
    expect(expired.status).toBe('EXPIRED');
  });

  it('CP-04: Cliente cancela su propia membresía activa (200 -> CANCELLED) y se refleja en /me', async () => {
    const plan = await createPlan({ price: 90, duration_days: 30 });

    const enrollRes = await api
      .post('/api/memberships')
      .set(manager.headers)
      .send({ user_id: client.user.id, plan_id: plan.id });
    expect(enrollRes.status).toBe(201);
    const memId = enrollRes.body.membership.id;

    const cancelRes = await api
      .patch(`/api/memberships/${memId}/cancel`)
      .set(client.headers);
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.membership.status).toBe('CANCELLED');

    const meRes = await api.get('/api/memberships/me').set(client.headers);
    expect(meRes.status).toBe(200);
    expect(meRes.body.memberships[0].status).toBe('CANCELLED');
  });

  it('CP-05: Rechaza volver a cancelar una membresía que ya está CANCELLED (409)', async () => {
    const plan = await createPlan({ price: 90, duration_days: 30 });

    const enrollRes = await api
      .post('/api/memberships')
      .set(manager.headers)
      .send({ user_id: client.user.id, plan_id: plan.id });
    expect(enrollRes.status).toBe(201);
    const memId = enrollRes.body.membership.id;

    const firstCancel = await api
      .patch(`/api/memberships/${memId}/cancel`)
      .set(client.headers);
    expect(firstCancel.status).toBe(200);

    const secondCancel = await api
      .patch(`/api/memberships/${memId}/cancel`)
      .set(client.headers);
    expect(secondCancel.status).toBe(409);
  });

  it('CP-06: MANAGER y otro CLIENT no tienen permisos para cancelar la membresía de un cliente (403)', async () => {
    const plan = await createPlan({ price: 90, duration_days: 30 });

    const enrollRes = await api
      .post('/api/memberships')
      .set(manager.headers)
      .send({ user_id: client.user.id, plan_id: plan.id });
    expect(enrollRes.status).toBe(201);
    const memId = enrollRes.body.membership.id;

    const managerCancel = await api
      .patch(`/api/memberships/${memId}/cancel`)
      .set(manager.headers);
    expect(managerCancel.status).toBe(403);

    const otherCancel = await api
      .patch(`/api/memberships/${memId}/cancel`)
      .set(otherClient.headers);
    expect(otherCancel.status).toBe(403);
  });

  it('CP-07: CLIENT no puede listar todas las membresías (403) y MANAGER sí puede filtrar por user_id (200)', async () => {
    const plan = await createPlan({ price: 90, duration_days: 30 });

    const enrollRes = await api
      .post('/api/memberships')
      .set(manager.headers)
      .send({ user_id: client.user.id, plan_id: plan.id });
    expect(enrollRes.status).toBe(201);

    const forbidden = await api.get('/api/memberships').set(client.headers);
    expect(forbidden.status).toBe(403);

    const adminRes = await api
      .get('/api/memberships')
      .query({ user_id: client.user.id })
      .set(manager.headers);
    expect(adminRes.status).toBe(200);
    expect(adminRes.body.memberships.some((m) => m.id === enrollRes.body.membership.id)).toBe(true);
  });

  it('CP-08: Rechaza acceso sin autenticación (401) y devuelve 404 para membresía inexistente', async () => {
    const unauthMe = await api.get('/api/memberships/me');
    expect(unauthMe.status).toBe(401);

    const unauthCancel = await api.patch('/api/memberships/MEM-NO-EXISTE/cancel');
    expect(unauthCancel.status).toBe(401);

    const notFound = await api
      .patch('/api/memberships/MEM-NO-EXISTE/cancel')
      .set(client.headers);
    expect(notFound.status).toBe(404);
  });
});
