import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db/index.js';
import { api, createTestClientUser, deleteTestUser, getManagerAuth } from './helpers.js';

describe('Complaints Endpoints (/api/complaints)', () => {
  let manager;
  let client;
  let createdComplaintId;

  beforeAll(async () => {
    manager = await getManagerAuth();
    client = await createTestClientUser();
  });

  afterAll(async () => {
    if (createdComplaintId) {
      await pool.query('DELETE FROM complaints WHERE id = $1', [createdComplaintId]);
    }
    await deleteTestUser(client?.user?.id);
  });

  it('POST /api/complaints registra una hoja de reclamación pública y devuelve código correlativo (201)', async () => {
    const res = await api.post('/api/complaints').send({
      name: 'Carlos Mendoza',
      dni: '70123456',
      email: 'carlos.reclamo@example.com',
      phone: '987654321',
      type: 'RECLAMO',
      amount: 90,
      description: 'Reembolso de mensualidad',
      detail: 'Se realizó un cobro duplicado en el sistema.',
    });

    expect(res.status).toBe(201);
    expect(res.body.complaint).toHaveProperty('id');
    expect(res.body.complaint.code).toMatch(/^REC-\d{5,}$/);
    expect(res.body.complaint.status).toBe('PENDIENTE');
    expect(res.body.complaint.due_date).toBeTruthy();
    createdComplaintId = res.body.complaint.id;
  });

  it('POST /api/complaints permite omitir el monto opcional (amount: null) (201)', async () => {
    const res = await api.post('/api/complaints').send({
      name: 'Lucia Vega',
      dni: '71234567',
      email: 'lucia.reclamo@example.com',
      type: 'QUEJA',
      amount: null,
      detail: 'Demora en atención en recepción.',
    });

    expect(res.status).toBe(201);
    expect(res.body.complaint.amount).toBeNull();
    await pool.query('DELETE FROM complaints WHERE id = $1', [res.body.complaint.id]);
  });

  it('POST /api/complaints rechaza datos inválidos (400)', async () => {
    const res = await api.post('/api/complaints').send({
      name: 'A',
      dni: '123',
      email: 'correo-invalido',
      type: 'OTRO',
      detail: 'abc',
    });

    expect(res.status).toBe(400);
  });

  it('GET /api/complaints rechaza acceso sin autenticación (401) y para CLIENT (403)', async () => {
    const unauth = await api.get('/api/complaints');
    expect(unauth.status).toBe(401);

    const forbidden = await api.get('/api/complaints').set(client.headers);
    expect(forbidden.status).toBe(403);
  });

  it('GET /api/complaints permite al MANAGER listar los reclamos (200)', async () => {
    const res = await api.get('/api/complaints').set(manager.headers);

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.complaints)).toBe(true);
    expect(res.body.complaints.some((c) => c.id === createdComplaintId)).toBe(true);
  });

  it('PATCH /api/complaints/:id/respond permite al MANAGER responder y bloquea doble respuesta (409)', async () => {
    const forbidden = await api
      .patch(`/api/complaints/${createdComplaintId}/respond`)
      .set(client.headers)
      .send({ response: 'Intento no autorizado de respuesta.' });
    expect(forbidden.status).toBe(403);

    const res = await api
      .patch(`/api/complaints/${createdComplaintId}/respond`)
      .set(manager.headers)
      .send({ response: 'Se procedió con el extorno del cobro duplicado.' });

    expect(res.status).toBe(200);
    expect(res.body.complaint.status).toBe('RESPONDIDO');
    expect(res.body.complaint.manager_response).toBe('Se procedió con el extorno del cobro duplicado.');
    expect(res.body.complaint.responded_at).toBeTruthy();

    const duplicate = await api
      .patch(`/api/complaints/${createdComplaintId}/respond`)
      .set(manager.headers)
      .send({ response: 'Segunda respuesta no permitida.' });
    expect(duplicate.status).toBe(409);
  });

  it('PATCH /api/complaints/:id/respond devuelve 404 para ID inexistente', async () => {
    const res = await api
      .patch('/api/complaints/CMP-NO-EXISTE/respond')
      .set(manager.headers)
      .send({ response: 'Respuesta para reclamo inexistente.' });

    expect(res.status).toBe(404);
  });
});
