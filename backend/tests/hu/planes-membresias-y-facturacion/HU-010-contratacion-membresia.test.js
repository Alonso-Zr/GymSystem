import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../../../src/db/index.js';
import { processCashChargeSchema, processChargeSchema } from '../../../src/schemas/payments.schema.js';
import {
  api,
  closeDb,
  createTestClientUser,
  deleteTestUser,
  getManagerAuth,
} from '../../helpers.js';

describe('HU-010 - Contratación de membresía (CP-01 a CP-12)', () => {
  let manager;
  let receptionist;
  let client;
  const createdPlanIds = [];

  const createPlan = async ({ name, price = 90, duration_days = 30, is_active = true } = {}) => {
    const res = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: name || `Plan HU010 ${Date.now()}_${Math.floor(Math.random() * 1000)}`,
        description: 'Plan de prueba para contratación',
        price,
        duration_days,
        is_active,
      });
    expect(res.status).toBe(201);
    createdPlanIds.push(res.body.plan.id);
    return res.body.plan;
  };

  beforeAll(async () => {
    manager = await getManagerAuth();
    const recepEmail = `laura.vega.hu010.${Date.now()}@example.com`;
    const recepPass = 'TestPassword123!';
    const recepDni = '70100002';
    const recepCreate = await api.post('/api/users').set(manager.headers).send({
      email: recepEmail,
      password: recepPass,
      first_name: 'Laura',
      last_name: 'Vega',
      tipo_documento: 'dni',
      numero_documento: recepDni,
      date_of_birth: '1995-05-10',
      role: 'RECEPTIONIST',
    });
    const recepLogin = await api.post('/api/auth/login').send({ email: recepEmail, password: recepPass });
    receptionist = {
      user: recepCreate.body.user,
      headers: { Authorization: `Bearer ${recepLogin.body.access_token}` },
    };
    client = await createTestClientUser({
      first_name: 'Luis',
      last_name: 'Rojas Díaz',
      tipo_documento: 'dni',
      numero_documento: '70100001',
      phone: '987654321',
      date_of_birth: '1998-04-12',
      email: `luis.hu010.${Date.now()}@example.com`,
    });
  });

  afterEach(async () => {
    if (client?.user?.id) {
      await pool.query('DELETE FROM invoices WHERE user_id = $1', [client.user.id]);
      await pool.query('DELETE FROM payments WHERE user_id = $1', [client.user.id]);
      await pool.query('DELETE FROM memberships WHERE user_id = $1', [client.user.id]);
      await pool.query('UPDATE users SET is_active = true WHERE id = $1', [client.user.id]);
    }
  });

  afterAll(async () => {
    while (createdPlanIds.length > 0) {
      const planId = createdPlanIds.pop();
      await pool.query('DELETE FROM invoices WHERE payment_id IN (SELECT id FROM payments WHERE plan_id = $1)', [planId]);
      await pool.query('DELETE FROM payments WHERE plan_id = $1', [planId]);
      await pool.query('DELETE FROM memberships WHERE plan_id = $1', [planId]);
      await pool.query('DELETE FROM plans WHERE id = $1', [planId]);
    }
    await deleteTestUser(receptionist?.user?.id);
    await deleteTestUser(client?.user?.id);
    await closeDb();
  });

  it('CP-01: Pago online simulado (Culqi mock) activa membresía y emite Boleta B001 (200)', async () => {
    const plan = await createPlan({ price: 118, duration_days: 30 });
    const payload = {
      plan_id: plan.id,
      token_id: 'mock_token_test_123',
      billing_details: {
        tipo_doc: '03',
        num_doc: client.numero_documento,
        rzn_social: 'TEST CLIENT',
      },
    };

    expect(processChargeSchema.safeParse(payload).success).toBe(true);

    const res = await api
      .post('/api/payments/charge')
      .set(client.headers)
      .send(payload);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.membership).toBeDefined();
    expect(res.body.membership.status).toBe('ACTIVE');
    expect(res.body.membership.plan_id).toBe(plan.id);
    expect(res.body.payment).toBeDefined();
    expect(res.body.payment.status).toBe('approved');
    expect(Number(res.body.payment.amount)).toBe(118);
    expect(res.body.invoice).toBeDefined();
    expect(res.body.invoice.serie).toBe('B001');
  });

  it('CP-02: Pago online solicitando Factura emite comprobante F001 con RUC e IGV 18% (200)', async () => {
    const plan = await createPlan({ price: 118, duration_days: 30 });

    const res = await api
      .post('/api/payments/charge')
      .set(client.headers)
      .send({
        plan_id: plan.id,
        token_id: 'mock_token_factura_123',
        billing_details: {
          tipo_doc: '01',
          num_doc: '20601234567',
          rzn_social: 'EMPRESA DEMO SAC',
          address: 'Av. Principal 123, Lima',
        },
      });

    expect(res.status).toBe(200);
    expect(res.body.invoice).toBeDefined();
    expect(res.body.invoice.tipo_doc).toBe('01');
    expect(res.body.invoice.serie).toBe('F001');
    expect(Number(res.body.invoice.mto_oper_gravadas)).toBe(100);
    expect(Number(res.body.invoice.mto_igv)).toBe(18);
    expect(Number(res.body.invoice.total_venta)).toBe(118);
  });

  it('CP-03: Recepcionista registra cobro presencial en efectivo y activa membresía (201)', async () => {
    const plan = await createPlan({ price: 90, duration_days: 30 });
    const payload = {
      client_id: client.user.id,
      plan_id: plan.id,
    };

    expect(processCashChargeSchema.safeParse(payload).success).toBe(true);

    const res = await api
      .post('/api/payments/cash-charge')
      .set(receptionist.headers)
      .send(payload);

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.membership).toBeDefined();
    expect(res.body.membership.status).toBe('ACTIVE');
    expect(res.body.payment).toBeDefined();
    expect(res.body.payment.status).toBe('approved');
    expect(Number(res.body.payment.amount)).toBe(90);
  });

  it('CP-04: CLIENT crea orden previa (create-order) y MANAGER recibe 403 al intentar crear orden', async () => {
    const plan = await createPlan({ price: 90, duration_days: 30 });

    const clientOrder = await api
      .post('/api/payments/create-order')
      .set(client.headers)
      .send({ plan_id: plan.id });
    expect(clientOrder.status).toBe(201);

    const managerOrder = await api
      .post('/api/payments/create-order')
      .set(manager.headers)
      .send({ plan_id: plan.id });
    expect(managerOrder.status).toBe(403);
  });

  it('CP-05: Rechaza contratar online o en efectivo si el cliente ya tiene membresía ACTIVE (409)', async () => {
    const plan = await createPlan({ price: 80, duration_days: 30 });

    const first = await api
      .post('/api/payments/cash-charge')
      .set(receptionist.headers)
      .send({ client_id: client.user.id, plan_id: plan.id });
    expect(first.status).toBe(201);

    const secondCash = await api
      .post('/api/payments/cash-charge')
      .set(receptionist.headers)
      .send({ client_id: client.user.id, plan_id: plan.id });
    expect(secondCash.status).toBe(409);

    const secondOnline = await api
      .post('/api/payments/charge')
      .set(client.headers)
      .send({ plan_id: plan.id, token_id: 'mock_token_dup_123' });
    expect(secondOnline.status).toBe(409);
  });

  it('CP-06: Permite renovar/contratar un nuevo plan después de cancelar la membresía anterior (200)', async () => {
    const planA = await createPlan({ price: 80, duration_days: 30 });
    const planB = await createPlan({ price: 150, duration_days: 90 });

    const first = await api
      .post('/api/payments/charge')
      .set(client.headers)
      .send({ plan_id: planA.id, token_id: 'mock_token_1' });
    expect(first.status).toBe(200);

    const cancelRes = await api
      .patch(`/api/memberships/${first.body.membership.id}/cancel`)
      .set(client.headers);
    expect(cancelRes.status).toBe(200);

    const renewRes = await api
      .post('/api/payments/charge')
      .set(client.headers)
      .send({ plan_id: planB.id, token_id: 'mock_token_2' });
    expect(renewRes.status).toBe(200);
    expect(renewRes.body.membership.status).toBe('ACTIVE');
    expect(renewRes.body.membership.plan_id).toBe(planB.id);
  });

  it('CP-07: Rechaza contratar un plan desactivado o inexistente (404)', async () => {
    const inactivePlan = await createPlan({ price: 70, duration_days: 30, is_active: false });

    const inactiveOnline = await api
      .post('/api/payments/charge')
      .set(client.headers)
      .send({ plan_id: inactivePlan.id, token_id: 'mock_token_inactivo' });
    expect(inactiveOnline.status).toBe(404);

    const inactiveCash = await api
      .post('/api/payments/cash-charge')
      .set(receptionist.headers)
      .send({ client_id: client.user.id, plan_id: inactivePlan.id });
    expect(inactiveCash.status).toBe(404);

    const missingPlan = await api
      .post('/api/payments/charge')
      .set(client.headers)
      .send({ plan_id: 'PLN-NO-EXISTE', token_id: 'mock_token_404' });
    expect(missingPlan.status).toBe(404);
  });

  it('CP-08: Rechaza cobro en efectivo para cliente inexistente (404) o desactivado (400)', async () => {
    const plan = await createPlan({ price: 90, duration_days: 30 });

    const missingClient = await api
      .post('/api/payments/cash-charge')
      .set(receptionist.headers)
      .send({ client_id: 'USR-NO-EXISTE', plan_id: plan.id });
    expect(missingClient.status).toBe(404);

    await pool.query('UPDATE users SET is_active = false WHERE id = $1', [client.user.id]);

    const disabledClient = await api
      .post('/api/payments/cash-charge')
      .set(receptionist.headers)
      .send({ client_id: client.user.id, plan_id: plan.id });
    expect(disabledClient.status).toBe(400);
  });

  it('CP-09: Rechaza payloads incompletos o inválidos en charge y cash-charge (400)', async () => {
    const badCharge = await api
      .post('/api/payments/charge')
      .set(client.headers)
      .send({});
    expect(badCharge.status).toBe(400);

    const badCash = await api
      .post('/api/payments/cash-charge')
      .set(receptionist.headers)
      .send({ client_id: client.user.id });
    expect(badCash.status).toBe(400);
  });

  it('CP-10: Rechaza acceso sin autenticación (401) y prohíbe a CLIENT y MANAGER usar cash-charge (403)', async () => {
    const unauthOrder = await api.post('/api/payments/create-order').send({ plan_id: 'PLN-TEST' });
    expect(unauthOrder.status).toBe(401);

    const unauthCharge = await api.post('/api/payments/charge').send({ plan_id: 'PLN-TEST', token_id: 'x' });
    expect(unauthCharge.status).toBe(401);

    const unauthCash = await api.post('/api/payments/cash-charge').send({ client_id: 'USR-1', plan_id: 'PLN-TEST' });
    expect(unauthCash.status).toBe(401);

    const clientCash = await api
      .post('/api/payments/cash-charge')
      .set(client.headers)
      .send({ client_id: client.user.id, plan_id: 'PLN-TEST' });
    expect(clientCash.status).toBe(403);

    const managerCash = await api
      .post('/api/payments/cash-charge')
      .set(manager.headers)
      .send({ client_id: client.user.id, plan_id: 'PLN-TEST' });
    expect(managerCash.status).toBe(403);
  });

  it('CP-11: Rechaza emitir Factura con RUC inválido o sin Razón Social (400)', async () => {
    const plan = await createPlan({ price: 90, duration_days: 30 });

    const badRuc = await api
      .post('/api/payments/charge')
      .set(client.headers)
      .send({
        plan_id: plan.id,
        token_id: `mock_token_${Date.now()}`,
        billing_details: {
          tipo_doc: '01',
          num_doc: '12345',
          rzn_social: 'EMPRESA DEMO',
        },
      });
    expect(badRuc.status).toBe(400);

    const noName = await api
      .post('/api/payments/cash-charge')
      .set(receptionist.headers)
      .send({
        client_id: client.user.id,
        plan_id: plan.id,
        billing_details: {
          tipo_doc: '01',
          num_doc: '20552103816',
          rzn_social: '',
        },
      });
    expect(noName.status).toBe(400);
  });

  it('CP-12: Cobro en efectivo a nombre de tercero con Carné de Extranjería registra código SUNAT 4 (201)', async () => {
    const plan = await createPlan({ price: 90, duration_days: 30 });

    const res = await api
      .post('/api/payments/cash-charge')
      .set(receptionist.headers)
      .send({
        client_id: client.user.id,
        plan_id: plan.id,
        billing_details: {
          tipo_doc: '03',
          client_tipo_documento: 'carnet_extranjeria',
          num_doc: '001234567',
          rzn_social: 'PAGADOR EXTRANJERO',
        },
      });

    expect(res.status).toBe(201);
    expect(res.body.invoice.tipo_doc).toBe('03');
    expect(res.body.invoice.client_tipo_doc).toBe('4');
    expect(res.body.invoice.client_num_doc).toBe('001234567');
  });
});
