import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { pool } from '../../../src/db/index.js';
import { createComplaintSchema } from '../../../src/schemas/complaint.schema.js';
import { api, closeDb, getManagerAuth } from '../../helpers.js';

describe('HU-026 - Registrar reclamo o queja (CP-01 a CP-04)', () => {
  const createdComplaintIds = [];

  afterEach(async () => {
    while (createdComplaintIds.length > 0) {
      const id = createdComplaintIds.pop();
      await pool.query('DELETE FROM complaints WHERE id = $1', [id]).catch(() => {});
    }
  });

  afterAll(async () => {
    await closeDb();
  });

  it('CP-01: Registro con datos válidos completos genera reclamo, plazo de atención y aparece para el gerente', async () => {
    const manager = await getManagerAuth();

    const payload = {
      name: 'Carlos Mendoza',
      dni: '45127890',
      email: 'carlos.mendoza@example.com',
      phone: '987654321',
      type: 'RECLAMO',
      amount: 120.0,
      description: 'Devolución del monto cobrado en exceso',
      detail: 'Cobro duplicado en mensualidad',
    };

    const res = await api.post('/api/complaints').send(payload);

    expect(res.status).toBe(201);
    expect(res.body.complaint).toBeDefined();
    expect(typeof res.body.emailSent).toBe('boolean');

    const created = res.body.complaint;
    createdComplaintIds.push(created.id);

    expect(created.name).toBe('Carlos Mendoza');
    expect(created.dni).toBe('45127890');
    expect(created.email).toBe('carlos.mendoza@example.com');
    expect(created.phone).toBe('987654321');
    expect(created.type).toBe('RECLAMO');
    expect(Number(created.amount)).toBeCloseTo(120.0, 2);
    expect(created.description).toBe('Devolución del monto cobrado en exceso');
    expect(created.detail).toBe('Cobro duplicado en mensualidad');
    expect(created.status).toBe('PENDIENTE');
    expect(created.due_date).toBeTruthy();

    const listRes = await api
      .get('/api/complaints')
      .set(manager.headers)
      .query({ type: 'RECLAMO' });

    expect(listRes.status).toBe(200);
    expect(Array.isArray(listRes.body.complaints)).toBe(true);
    expect(listRes.body.complaints.some((c) => c.id === created.id)).toBe(true);
  });

  it('CP-02: Registro de queja con campos opcionales vacíos registra correctamente y aparece para el gerente', async () => {
    const manager = await getManagerAuth();

    const payload = {
      name: 'Sofía Paredes',
      dni: '71234568',
      email: 'sofia.paredes@example.com',
      phone: '',
      type: 'QUEJA',
      amount: '',
      description: '',
      detail: 'Demora en la atención en recepción',
    };

    const res = await api.post('/api/complaints').send(payload);

    expect(res.status).toBe(201);
    expect(res.body.complaint).toBeDefined();

    const created = res.body.complaint;
    createdComplaintIds.push(created.id);

    expect(created.name).toBe('Sofía Paredes');
    expect(created.dni).toBe('71234568');
    expect(created.type).toBe('QUEJA');
    expect(created.detail).toBe('Demora en la atención en recepción');
    expect(created.phone).toBeNull();
    expect(created.amount).toBeNull();
    expect(created.description).toBeNull();

    const listRes = await api
      .get('/api/complaints')
      .set(manager.headers)
      .query({ type: 'QUEJA' });

    expect(listRes.status).toBe(200);
    expect(listRes.body.complaints.some((c) => c.id === created.id)).toBe(true);
  });

  it('CP-03: Campos obligatorios vacíos o detalle en blanco impiden el registro y señalan errores', async () => {
    const schemaCheckEmpty = createComplaintSchema.safeParse({});
    expect(schemaCheckEmpty.success).toBe(false);

    const schemaCheckBlankDetail = createComplaintSchema.safeParse({
      name: 'Carlos Mendoza',
      dni: '45127890',
      email: 'carlos.mendoza@example.com',
      type: 'RECLAMO',
      detail: '   ',
    });
    expect(schemaCheckBlankDetail.success).toBe(false);

    const resEmpty = await api.post('/api/complaints').send({});
    expect(resEmpty.status).toBe(400);

    const resBlankDetail = await api.post('/api/complaints').send({
      name: 'Carlos Mendoza',
      dni: '45127890',
      email: 'carlos.mendoza@example.com',
      type: 'RECLAMO',
      detail: '   ',
    });
    expect(resBlankDetail.status).toBe(400);

    const { rows } = await pool.query(
      `SELECT id FROM complaints WHERE dni = '45127890' AND detail = ''`
    );
    expect(rows).toHaveLength(0);
  });

  it('CP-04: Detalle con menos de 5 caracteres impide el envío y muestra el motivo', async () => {
    const res = await api.post('/api/complaints').send({
      name: 'Carlos Mendoza',
      dni: '45127890',
      email: 'carlos.mendoza@example.com',
      type: 'RECLAMO',
      detail: 'Hola',
    });

    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toMatch(/al menos 5 caracteres/i);
  });
});