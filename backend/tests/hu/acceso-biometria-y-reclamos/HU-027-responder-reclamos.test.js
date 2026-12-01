import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { pool } from '../../../src/db/index.js';
import { api, closeDb, createTestClientUser, deleteTestUser, getManagerAuth } from '../../helpers.js';

const { sendReceiptMock, sendResponseMock } = vi.hoisted(() => ({
  sendReceiptMock: vi.fn().mockResolvedValue({ sent: true }),
  sendResponseMock: vi.fn().mockResolvedValue({ sent: true }),
}));

vi.mock('../../../src/lib/mailer.js', () => ({
  sendComplaintReceiptEmail: sendReceiptMock,
  sendComplaintResponseEmail: sendResponseMock,
}));

describe('HU-027 - Responder reclamos (CP-01 a CP-06)', () => {
  let manager;
  let client;
  const createdIds = [];

  const createSampleComplaint = async (overrides = {}) => {
    const res = await api.post('/api/complaints').send({
      name: 'Carlos Mendoza',
      dni: '45127890',
      email: 'carlos.mendoza@example.com',
      phone: '987654321',
      type: 'RECLAMO',
      amount: 120,
      description: 'Devolución del cobro',
      detail: 'Cobro duplicado en mensualidad',
      ...overrides,
    });
    expect(res.status).toBe(201);
    createdIds.push(res.body.complaint.id);
    return res.body.complaint;
  };

  beforeAll(async () => {
    manager = await getManagerAuth();
    client = await createTestClientUser();
  });

  afterEach(async () => {
    vi.clearAllMocks();
    sendResponseMock.mockResolvedValue({ sent: true });
    while (createdIds.length > 0) {
      const id = createdIds.pop();
      await pool.query('DELETE FROM complaints WHERE id = $1', [id]).catch(() => {});
    }
  });

  afterAll(async () => {
    await deleteTestUser(client?.user?.id);
    await closeDb();
  });

  it('CP-01: Gerente lista reclamos con fecha límite calculada a 15 días hábiles', async () => {
    const created = await createSampleComplaint();

    const res = await api.get('/api/complaints').set(manager.headers);
    expect(res.status).toBe(200);
    const found = res.body.complaints.find((c) => c.id === created.id);
    expect(found).toBeDefined();
    expect(found).toMatchObject({
      code: created.code,
      name: 'Carlos Mendoza',
      email: 'carlos.mendoza@example.com',
      type: 'RECLAMO',
      detail: 'Cobro duplicado en mensualidad',
      status: 'PENDIENTE',
    });

    const start = new Date(created.created_at);
    const expectedDue = new Date(start);
    let businessDays = 0;
    while (businessDays < 15) {
      expectedDue.setDate(expectedDue.getDate() + 1);
      const day = expectedDue.getDay();
      if (day !== 0 && day !== 6) businessDays += 1;
    }
    expect(new Date(found.due_date).toISOString().slice(0, 10)).toBe(expectedDue.toISOString().slice(0, 10));

    const clientForbidden = await api.get('/api/complaints').set(client.headers);
    expect(clientForbidden.status).toBe(403);
  });

  it('CP-02: Responde reclamo dentro del plazo, actualiza estado y envía correo al consumidor', async () => {
    const created = await createSampleComplaint();

    const res = await api
      .patch(`/api/complaints/${created.id}/respond`)
      .set(manager.headers)
      .send({ response: 'Se procedió con el reembolso correspondiente en su cuenta.' });

    expect(res.status).toBe(200);
    expect(res.body.emailSent).toBe(true);
    expect(res.body.complaint).toMatchObject({
      id: created.id,
      status: 'RESPONDIDO',
      manager_response: 'Se procedió con el reembolso correspondiente en su cuenta.',
    });
    expect(res.body.complaint.responded_at).toBeTruthy();
    expect(sendResponseMock).toHaveBeenCalledTimes(1);
    expect(sendResponseMock.mock.calls[0][0].email).toBe('carlos.mendoza@example.com');
  });

  it('CP-03: Permite responder un reclamo cuyo plazo de 15 días hábiles ya venció', async () => {
    const created = await createSampleComplaint();
    await pool.query(
      "UPDATE complaints SET due_date = NOW() - INTERVAL '3 days' WHERE id = $1",
      [created.id]
    );

    const res = await api
      .patch(`/api/complaints/${created.id}/respond`)
      .set(manager.headers)
      .send({ response: 'Atención registrada fuera de plazo con solución aplicada.' });

    expect(res.status).toBe(200);
    expect(res.body.complaint.status).toBe('RESPONDIDO');
    expect(res.body.emailSent).toBe(true);
    expect(sendResponseMock).toHaveBeenCalledTimes(1);
  });

  it('CP-04: Rechaza enviar respuesta vacía o inválida y mantiene el reclamo pendiente', async () => {
    const created = await createSampleComplaint();

    for (const body of [{}, { response: '' }, { response: '   ' }]) {
      const res = await api
        .patch(`/api/complaints/${created.id}/respond`)
        .set(manager.headers)
        .send(body);
      expect(res.status).toBe(400);
    }

    const check = await pool.query('SELECT status, manager_response FROM complaints WHERE id = $1', [created.id]);
    expect(check.rows[0].status).toBe('PENDIENTE');
    expect(check.rows[0].manager_response).toBeNull();
  });

  it('CP-05: Informa si falla el correo o el servidor y permite reintentar ante fallo del servidor', async () => {
    const c1 = await createSampleComplaint();
    sendResponseMock.mockRejectedValueOnce(new Error('SMTP caído'));

    const mailFailRes = await api
      .patch(`/api/complaints/${c1.id}/respond`)
      .set(manager.headers)
      .send({ response: 'Respuesta guardada aunque falle el envío de correo.' });

    expect(mailFailRes.status).toBe(200);
    expect(mailFailRes.body.emailSent).toBe(false);
    expect(mailFailRes.body.complaint.status).toBe('RESPONDIDO');

    const c2 = await createSampleComplaint();
    const querySpy = vi.spyOn(pool, 'query').mockRejectedValueOnce(new Error('Fallo temporal de BD'));
    const serverFailRes = await api
      .patch(`/api/complaints/${c2.id}/respond`)
      .set(manager.headers)
      .send({ response: 'Intento cuando falla la base de datos.' });
    querySpy.mockRestore();

    expect(serverFailRes.status).toBe(500);

    const retryRes = await api
      .patch(`/api/complaints/${c2.id}/respond`)
      .set(manager.headers)
      .send({ response: 'Reintento exitoso tras recuperar el servidor.' });

    expect(retryRes.status).toBe(200);
    expect(retryRes.body.complaint.status).toBe('RESPONDIDO');
  });

  it('CP-06: Rechaza respuesta con menos de 5 caracteres y mantiene el reclamo pendiente', async () => {
    const created = await createSampleComplaint();

    for (const shortResponse of ['Ok.', 'No', '  ab  ']) {
      const res = await api
        .patch(`/api/complaints/${created.id}/respond`)
        .set(manager.headers)
        .send({ response: shortResponse });

      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).toMatch(/al menos 5 caracteres/i);
    }

    const check = await pool.query('SELECT status, manager_response FROM complaints WHERE id = $1', [created.id]);
    expect(check.rows[0].status).toBe('PENDIENTE');
    expect(check.rows[0].manager_response).toBeNull();
  });
});
