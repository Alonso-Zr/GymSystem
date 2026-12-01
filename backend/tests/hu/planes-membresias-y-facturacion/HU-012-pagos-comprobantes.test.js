import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../../../src/db/index.js';
import { buildSunatQrText } from '../../../src/lib/apisperu.js';
import {
  api,
  closeDb,
  createTestClientUser,
  deleteTestUser,
  getManagerAuth,
} from '../../helpers.js';

describe('HU-012 - Consultar pagos y descargar comprobantes (CP-01 a CP-09)', () => {
  let manager;
  let client;
  let otherClient;
  const createdPlanIds = [];

  const createPlanAndPay = async (targetClient = client, billingDetails = {
    tipo_doc: '03',
    num_doc: '70120001',
    rzn_social: 'Luis Rojas Díaz',
  }) => {
    const planRes = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: `Plan HU012 ${Date.now()}_${Math.floor(Math.random() * 1000)}`,
        description: 'Plan para pruebas de pagos y comprobantes',
        price: 118,
        duration_days: 30,
        is_active: true,
      });
    expect(planRes.status).toBe(201);
    const plan = planRes.body.plan;
    createdPlanIds.push(plan.id);

    const chargeRes = await api
      .post('/api/payments/charge')
      .set(targetClient.headers)
      .send({
        plan_id: plan.id,
        token_id: `mock_token_hu012_${Date.now()}`,
        billing_details: billingDetails,
      });
    expect(chargeRes.status).toBe(200);
    return chargeRes.body;
  };

  beforeAll(async () => {
    manager = await getManagerAuth();
    client = await createTestClientUser({
      first_name: 'Luis',
      last_name: 'Rojas Díaz',
      tipo_documento: 'dni',
      numero_documento: '70120001',
      phone: '987654321',
      date_of_birth: '1998-04-12',
      email: `luis.hu012.${Date.now()}@example.com`,
    });
    otherClient = await createTestClientUser({
      first_name: 'Ana',
      last_name: 'Torres Vega',
      tipo_documento: 'dni',
      numero_documento: '70120002',
      phone: '987654321',
      date_of_birth: '1998-04-12',
      email: `ana.hu012.${Date.now()}@example.com`,
    });
  });

  afterEach(async () => {
    for (const u of [client, otherClient]) {
      if (u?.user?.id) {
        await pool.query('DELETE FROM invoices WHERE user_id = $1', [u.user.id]);
        await pool.query('DELETE FROM payments WHERE user_id = $1', [u.user.id]);
        await pool.query('DELETE FROM memberships WHERE user_id = $1', [u.user.id]);
      }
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
    await deleteTestUser(client?.user?.id);
    await deleteTestUser(otherClient?.user?.id);
    await closeDb();
  });

  it('CP-01: Cliente sin pagos consulta /api/payments/me y /api/invoices/my recibiendo listas vacías (200)', async () => {
    const paymentsRes = await api.get('/api/payments/me').set(client.headers);
    expect(paymentsRes.status).toBe(200);
    expect(paymentsRes.body.payments).toEqual([]);

    const invoicesRes = await api.get('/api/invoices/my').set(client.headers);
    expect(invoicesRes.status).toBe(200);
    expect(invoicesRes.body.invoices).toEqual([]);
  });

  it('CP-02: Cliente consulta su historial de pagos y detalle de un pago propio (200)', async () => {
    const { payment } = await createPlanAndPay(client);

    const listRes = await api.get('/api/payments/me').set(client.headers);
    expect(listRes.status).toBe(200);
    expect(listRes.body.payments.some((p) => p.id === payment.id)).toBe(true);

    const detailRes = await api.get(`/api/payments/${payment.id}`).set(client.headers);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.payment.id).toBe(payment.id);
    expect(Number(detailRes.body.payment.amount)).toBe(118);
  });

  it('CP-03: Cliente lista sus comprobantes electrónicos emitidos en /api/invoices/my (200)', async () => {
    const { invoice } = await createPlanAndPay(client);

    const res = await api.get('/api/invoices/my').set(client.headers);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.invoices)).toBe(true);

    const found = res.body.invoices.find((i) => i.id === invoice.id);
    expect(found).toBeDefined();
    expect(found.serie).toBe('B001');
    expect(Number(found.total_venta)).toBe(118);
  });

  it('CP-04: Cliente descarga su comprobante en formato PDF válido con cabecera y contenido (200)', async () => {
    const { invoice } = await createPlanAndPay(client);

    const res = await api
      .get(`/api/invoices/${invoice.id}/pdf`)
      .set(client.headers);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/pdf/i);
    expect(res.headers['content-disposition']).toMatch(/\.pdf/i);
    expect(Buffer.isBuffer(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThan(500);
    expect(res.body.subarray(0, 4).toString('utf8')).toBe('%PDF');
  });

  it('CP-05: Otro CLIENT no puede ver el detalle de un pago ajeno ni descargar su PDF (403)', async () => {
    const { payment, invoice } = await createPlanAndPay(client);

    const payRes = await api
      .get(`/api/payments/${payment.id}`)
      .set(otherClient.headers);
    expect(payRes.status).toBe(403);

    const pdfRes = await api
      .get(`/api/invoices/${invoice.id}/pdf`)
      .set(otherClient.headers);
    expect(pdfRes.status).toBe(403);
  });

  it('CP-06: MANAGER sí puede descargar el PDF de un comprobante de cliente para soporte (200)', async () => {
    const { invoice } = await createPlanAndPay(client);

    const res = await api
      .get(`/api/invoices/${invoice.id}/pdf`)
      .set(manager.headers);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/pdf/i);
  });

  it('CP-07: Devuelve 404 al consultar un pago o descargar un comprobante inexistente', async () => {
    const pay404 = await api
      .get('/api/payments/PAY-NO-EXISTE')
      .set(client.headers);
    expect(pay404.status).toBe(404);

    const pdf404 = await api
      .get('/api/invoices/INV-NO-EXISTE/pdf')
      .set(client.headers);
    expect(pdf404.status).toBe(404);
  });

  it('CP-08: Rechaza acceso sin autenticación en pagos y comprobantes (401)', async () => {
    const payListUnauth = await api.get('/api/payments/me');
    expect(payListUnauth.status).toBe(401);

    const payDetailUnauth = await api.get('/api/payments/PAY-TEST');
    expect(payDetailUnauth.status).toBe(401);

    const invListUnauth = await api.get('/api/invoices/my');
    expect(invListUnauth.status).toBe(401);

    const invPdfUnauth = await api.get('/api/invoices/INV-TEST/pdf');
    expect(invPdfUnauth.status).toBe(401);
  });

  it('CP-09: Genera el texto QR SUNAT oficial (RS 318-2017) para Boleta y Factura', () => {
    const qrText = buildSunatQrText({
      tipoDoc: '01',
      serie: 'F001',
      correlativo: 2,
      mtoIGV: 13.73,
      mtoImpVenta: 90.0,
      fechaEmision: '2026-11-30T10:00:00-05:00',
      company: { ruc: '20609494358' },
      client: { tipoDoc: '6', numDoc: '20552103816' },
    });

    expect(qrText).toBe('20609494358|01|F001|00000002|13.73|90.00|2026-11-30|6|20552103816|');
  });
});
