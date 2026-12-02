import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../../../src/db/index.js';
import {
  api,
  closeDb,
  createTestClientUser,
  deleteTestUser,
  getManagerAuth,
} from '../../helpers.js';

describe('HU-009 - Consultar planes disponibles (CP-01 a CP-06)', () => {
  let manager;
  let client;
  const createdPlanIds = [];

  beforeAll(async () => {
    manager = await getManagerAuth();
    client = await createTestClientUser({
      first_name: 'Luis',
      last_name: 'Rojas Díaz',
      tipo_documento: 'dni',
      numero_documento: '70090001',
      phone: '987654321',
      date_of_birth: '1998-04-12',
      email: `luis.hu009.${Date.now()}@example.com`,
    });
  });

  afterEach(async () => {
    while (createdPlanIds.length > 0) {
      const planId = createdPlanIds.pop();
      await pool.query('DELETE FROM plans WHERE id = $1', [planId]).catch(() => {});
    }
  });

  afterAll(async () => {
    await deleteTestUser(client?.user?.id);
    await closeDb();
  });

  it('CP-01: GET /api/plans es público y devuelve planes activos junto al catálogo de clases (200)', async () => {
    const createRes = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: `Plan Público ${Date.now()}`,
        description: 'Plan visible para visitantes',
        price: 85,
        duration_days: 30,
        nivel_clases: 'basicas',
        is_active: true,
      });
    expect(createRes.status).toBe(201);
    const createdPlan = createRes.body.plan;
    createdPlanIds.push(createdPlan.id);

    const res = await api.get('/api/plans');

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.plans)).toBe(true);
    expect(Array.isArray(res.body.catalog)).toBe(true);

    const found = res.body.plans.find((p) => p.id === createdPlan.id);
    expect(found).toBeDefined();
    expect(found.name).toBe(createdPlan.name);
    expect(found.description).toBe('Plan visible para visitantes');
    expect(Number(found.price)).toBe(85);
    expect(found.duration_days).toBe(30);
    expect(found.nivel_clases).toBe('basicas');
    expect(found.is_active).toBe(true);
  });

  it('CP-02: GET /api/plans oculta los planes creados como inactivos (is_active: false)', async () => {
    const inactiveRes = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: `Plan Oculto ${Date.now()}`,
        description: 'Plan deshabilitado',
        price: 60,
        duration_days: 30,
        is_active: false,
      });
    expect(inactiveRes.status).toBe(201);
    const inactiveId = inactiveRes.body.plan.id;
    createdPlanIds.push(inactiveId);

    const publicRes = await api.get('/api/plans');
    expect(publicRes.status).toBe(200);
    expect(publicRes.body.plans.some((p) => p.id === inactiveId)).toBe(false);
    expect(publicRes.body.plans.every((p) => p.is_active === true)).toBe(true);
  });

  it('CP-03: GET /api/plans devuelve el catálogo de clases activas (básicas y especializadas) y oculta planes inactivos también a CLIENT', async () => {
    const inactiveRes = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: `Plan Oculto Cliente ${Date.now()}`,
        description: 'Plan inactivo para validar filtro por rol',
        price: 95,
        duration_days: 30,
        is_active: false,
      });
    expect(inactiveRes.status).toBe(201);
    const inactiveId = inactiveRes.body.plan.id;
    createdPlanIds.push(inactiveId);

    const res = await api.get('/api/plans').set(client.headers);
    expect(res.status).toBe(200);
    expect(res.body.plans.some((p) => p.id === inactiveId)).toBe(false);
    expect(res.body.catalog.length).toBeGreaterThan(0);
    expect(res.body.catalog.every((c) => c.is_active === true)).toBe(true);
    expect(res.body.catalog.some((c) => c.categoria === 'basica')).toBe(true);
    expect(res.body.catalog.some((c) => c.categoria === 'especializada')).toBe(true);

    const detailInactive = await api.get(`/api/plans/${inactiveId}`).set(client.headers);
    expect(detailInactive.status).toBe(404);
  });

  it('CP-04: Al desactivar un plan desaparece del catálogo público y al reactivarlo vuelve a mostrarse', async () => {
    const createRes = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: `Plan Toggle ${Date.now()}`,
        description: 'Plan para probar visibilidad',
        price: 75,
        duration_days: 30,
        is_active: true,
      });
    expect(createRes.status).toBe(201);
    const planId = createRes.body.plan.id;
    createdPlanIds.push(planId);

    await api
      .patch(`/api/plans/${planId}`)
      .set(manager.headers)
      .send({ is_active: false });

    const whileInactive = await api.get('/api/plans');
    expect(whileInactive.status).toBe(200);
    expect(whileInactive.body.plans.some((p) => p.id === planId)).toBe(false);

    await api
      .patch(`/api/plans/${planId}`)
      .set(manager.headers)
      .send({ is_active: true });

    const afterReactivate = await api.get('/api/plans');
    expect(afterReactivate.status).toBe(200);
    expect(afterReactivate.body.plans.some((p) => p.id === planId)).toBe(true);
  });

  it('CP-05: GET /api/plans/:id devuelve el detalle completo de un plan activo (200)', async () => {
    const createRes = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: `Plan Detalle ${Date.now()}`,
        description: 'Detalle completo del plan',
        price: 120,
        duration_days: 60,
        nivel_clases: 'basicas',
        is_active: true,
      });
    expect(createRes.status).toBe(201);
    const planId = createRes.body.plan.id;
    createdPlanIds.push(planId);

    const res = await api.get(`/api/plans/${planId}`);
    expect(res.status).toBe(200);
    expect(res.body.plan).toBeDefined();
    expect(res.body.plan.id).toBe(planId);
    expect(Number(res.body.plan.price)).toBe(120);
    expect(res.body.plan.duration_days).toBe(60);
    expect(res.body.plan.nivel_clases).toBe('basicas');
  });

  it('CP-06: GET /api/plans/:id devuelve 404 para ID inexistente o plan inactivo', async () => {
    const notFound = await api.get('/api/plans/PLN-NO-EXISTE');
    expect(notFound.status).toBe(404);

    const inactiveRes = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: `Plan Privado ${Date.now()}`,
        description: 'No visible al público',
        price: 65,
        duration_days: 30,
        is_active: false,
      });
    expect(inactiveRes.status).toBe(201);
    const inactiveId = inactiveRes.body.plan.id;
    createdPlanIds.push(inactiveId);

    const hiddenRes = await api.get(`/api/plans/${inactiveId}`);
    expect(hiddenRes.status).toBe(404);
  });
});
