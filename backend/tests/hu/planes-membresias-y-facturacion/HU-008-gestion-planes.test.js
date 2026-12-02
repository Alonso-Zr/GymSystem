import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../../../src/db/index.js';
import { createPlanSchema, updatePlanSchema } from '../../../src/schemas/plans.schema.js';
import {
  api,
  closeDb,
  createTestClientUser,
  deleteTestUser,
  getManagerAuth,
} from '../../helpers.js';

describe('HU-008 - Gestión de planes de membresía (CP-01 a CP-13)', () => {
  let manager;
  let client;
  const createdPlanIds = [];

  const cleanupPlanByName = async (name) => {
    const { rows } = await pool.query(
      'SELECT id FROM plans WHERE LOWER(TRIM(name)) = LOWER(TRIM($1))',
      [name]
    );
    for (const row of rows) {
      await pool.query('DELETE FROM memberships WHERE plan_id = $1', [row.id]).catch(() => {});
      await pool.query('DELETE FROM plans WHERE id = $1', [row.id]).catch(() => {});
    }
  };

  beforeAll(async () => {
    manager = await getManagerAuth();
    client = await createTestClientUser({
      first_name: 'Luis',
      last_name: 'Rojas Díaz',
      tipo_documento: 'dni',
      numero_documento: '70080001',
      phone: '987654321',
      date_of_birth: '1998-04-12',
      email: `luis.hu008.${Date.now()}@example.com`,
    });
  });

  afterEach(async () => {
    while (createdPlanIds.length > 0) {
      const planId = createdPlanIds.pop();
      await pool.query('DELETE FROM memberships WHERE plan_id = $1', [planId]).catch(() => {});
      await pool.query('DELETE FROM plans WHERE id = $1', [planId]).catch(() => {});
    }
  });

  afterAll(async () => {
    await deleteTestUser(client?.user?.id);
    await closeDb();
  });

  it('CP-01: Crear plan válido como gerente (201)', async () => {
    await cleanupPlanByName('Plan HU008');
    const payload = {
      name: 'Plan HU008',
      description: 'Acceso completo a máquinas y pesas',
      price: 90,
      duration_days: 30,
      nivel_clases: 'ninguna',
      is_active: true,
    };

    expect(createPlanSchema.safeParse(payload).success).toBe(true);

    const res = await api
      .post('/api/plans')
      .set(manager.headers)
      .send(payload);

    expect(res.status).toBe(201);
    expect(res.body.plan).toBeDefined();
    expect(res.body.plan.name).toBe('Plan HU008');
    expect(Number(res.body.plan.price)).toBe(90);
    expect(res.body.plan.duration_days).toBe(30);
    expect(res.body.plan.nivel_clases).toBe('ninguna');
    expect(res.body.plan.is_active).toBe(true);
    createdPlanIds.push(res.body.plan.id);

    const listRes = await api.get('/api/plans/all').set(manager.headers);
    expect(listRes.status).toBe(200);
    expect(listRes.body.plans.some((p) => p.id === res.body.plan.id)).toBe(true);
  });

  it('CP-02: Campos obligatorios vacíos (400)', async () => {
    const res = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: ' ',
        description: '',
        price: 50,
        duration_days: 30,
        nivel_clases: 'ninguna',
        is_active: true,
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toBeTruthy();
  });

  it('CP-03: Precio inválido o menor al mínimo (400)', async () => {
    for (const badPrice of [5, -10, 19.5]) {
      const res = await api
        .post('/api/plans')
        .set(manager.headers)
        .send({
          name: 'Plan Precio',
          description: 'Plan con precio inválido',
          price: badPrice,
          duration_days: 30,
          nivel_clases: 'ninguna',
          is_active: true,
        });

      expect(res.status, `price=${badPrice}`).toBe(400);
      expect(res.body.error).toBeTruthy();
    }
  });

  it('CP-04: Duración inválida (400)', async () => {
    for (const badDays of [0, -15, 366, 30.5]) {
      const res = await api
        .post('/api/plans')
        .set(manager.headers)
        .send({
          name: 'Plan Duracion',
          description: 'Plan con duración inválida',
          price: 60,
          duration_days: badDays,
          nivel_clases: 'ninguna',
          is_active: true,
        });

      expect(res.status, `duration_days=${badDays}`).toBe(400);
      expect(res.body.error).toBeTruthy();
    }
  });

  it('CP-05: Nombre de plan duplicado (409)', async () => {
    await cleanupPlanByName('Plan Duplicado');
    const first = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: 'Plan Duplicado',
        description: 'Primer plan creado',
        price: 80,
        duration_days: 30,
        nivel_clases: 'ninguna',
        is_active: true,
      });
    expect(first.status).toBe(201);
    createdPlanIds.push(first.body.plan.id);

    const exactDup = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: 'Plan Duplicado',
        description: 'Segundo plan con mismo nombre',
        price: 100,
        duration_days: 60,
        nivel_clases: 'ninguna',
        is_active: true,
      });
    expect(exactDup.status).toBe(409);

    const caseDup = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: 'PLAN DUPLICADO',
        description: 'Segundo plan con mismo nombre',
        price: 100,
        duration_days: 60,
        nivel_clases: 'ninguna',
        is_active: true,
      });
    expect(caseDup.status).toBe(409);
  });

  it('CP-06: Editar precio, nivel y estado (200)', async () => {
    await cleanupPlanByName('Plan Editable');
    const createRes = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: 'Plan Editable',
        description: 'Plan para editar',
        price: 70,
        duration_days: 30,
        nivel_clases: 'ninguna',
        is_active: true,
      });
    expect(createRes.status).toBe(201);
    const planId = createRes.body.plan.id;
    createdPlanIds.push(planId);

    const patchRes = await api
      .patch(`/api/plans/${planId}`)
      .set(manager.headers)
      .send({
        price: 110,
        nivel_clases: 'todas',
        is_active: false,
      });

    expect(patchRes.status).toBe(200);
    expect(Number(patchRes.body.plan.price)).toBe(110);
    expect(patchRes.body.plan.nivel_clases).toBe('todas');
    expect(patchRes.body.plan.is_active).toBe(false);
  });

  it('CP-07: Edición con cuerpo vacío (400)', async () => {
    await cleanupPlanByName('Plan Edicion');
    const createRes = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: 'Plan Edicion',
        description: 'Plan para probar campos inválido',
        price: 75,
        duration_days: 30,
        nivel_clases: 'ninguna',
        is_active: true,
      });
    expect(createRes.status).toBe(201);
    const planId = createRes.body.plan.id;
    createdPlanIds.push(planId);

    expect(updatePlanSchema.safeParse({}).success).toBe(false);
    const emptyBody = await api
      .patch(`/api/plans/${planId}`)
      .set(manager.headers)
      .send({});
    expect(emptyBody.status).toBe(400);

    const emptyFields = await api
      .patch(`/api/plans/${planId}`)
      .set(manager.headers)
      .send({ name: '', description: '' });
    expect(emptyFields.status).toBe(400);

    const after = await api.get(`/api/plans/${planId}`).set(manager.headers);
    expect(after.status).toBe(200);
    expect(after.body.plan.name).toBe('Plan Edicion');
  });

  it('CP-08: Eliminar plan sin membresías (204)', async () => {
    await cleanupPlanByName('Eliminacion');
    const createRes = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: 'Eliminacion',
        description: 'Plan para eliminar',
        price: 55,
        duration_days: 15,
        nivel_clases: 'ninguna',
        is_active: true,
      });
    expect(createRes.status).toBe(201);
    const planId = createRes.body.plan.id;

    const delRes = await api.delete(`/api/plans/${planId}`).set(manager.headers);
    expect(delRes.status).toBe(204);

    const getRes = await api.get(`/api/plans/${planId}`).set(manager.headers);
    expect(getRes.status).toBe(404);
  });

  it('CP-09: Valores límites inválidos para título y descripción (400)', async () => {
    const cases = [
      {
        name: 'ABCDE1234',
        description: 'Descripción válida de prueba',
        price: 100,
        duration_days: 7,
      },
      {
        name: 'vxvdrWClcLBOeTZXsWWIfgsDWpKQVjTREPgIrjgIkACIZyY1gM4fecZtWlSifSljczrZjQM',
        description: 'Descripción válida de prueba',
        price: 100,
        duration_days: 200,
      },
      {
        name: 'Valor Inferior Descripcion',
        description: 'FGHIJKLMO',
        price: 10,
        duration_days: 240,
      },
      {
        name: 'Valor Superior Descripcion',
        description: '2Bhw8ZAdUlhYPfwZWrkyvrdON6yNRxpmMshS0nSlS5lzNKIzeVdVJGxpY3OyuwPRWjvx4vR6jhBgDFvWzCFvvcp9WaTB1bY7ue133hNAGyzFloEfalUkPbcU4fd3ROtLlgMG5MXd6Y2zLBCOBlG7Tt11M2E4F0eOdOmjYF9oLfAJjyKxT69OExavyq0shb2vhrdqhEfmWqY1U3wbZ5D5xK2gVVrA7tIBQ2VhCdkZe9jRiLNUSO8E62yENL0',
        price: 2000,
        duration_days: 240,
      },
    ];

    for (const payload of cases) {
      const res = await api
        .post('/api/plans')
        .set(manager.headers)
        .send({ ...payload, nivel_clases: 'ninguna', is_active: true });
      expect(res.status, payload.name).toBe(400);
    }
  });

  it('CP-10: Valores límite inválidos exactos (400)', async () => {
    const cases = [
      { name: 'Valor Inferior Dias', description: 'Descripción válida de prueba', price: 100, duration_days: 6 },
      { name: 'Valor Superior Dias', description: 'Descripción válida de prueba', price: 100, duration_days: 366 },
      { name: 'Valor Inferior Precio', description: 'Descripción válida de prueba', price: 9, duration_days: 240 },
      { name: 'Valor Superior Precio', description: 'Descripción válida de prueba', price: 2001, duration_days: 240 },
    ];

    for (const payload of cases) {
      const res = await api
        .post('/api/plans')
        .set(manager.headers)
        .send({ ...payload, nivel_clases: 'ninguna', is_active: true });
      expect(res.status, payload.name).toBe(400);
    }
  });

  it('CP-11: Listado administrativo incluye activos e inactivos (200)', async () => {
    await cleanupPlanByName('Plan Listado');
    await cleanupPlanByName('Plan Listar');

    const activeRes = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: 'Plan Listado',
        description: 'Plan activo válido',
        price: 60,
        duration_days: 30,
        nivel_clases: 'ninguna',
        is_active: true,
      });
    const inactiveRes = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: 'Plan Listar',
        description: 'Plan desactivado',
        price: 70,
        duration_days: 30,
        nivel_clases: 'ninguna',
        is_active: false,
      });

    expect(activeRes.status).toBe(201);
    expect(inactiveRes.status).toBe(201);
    createdPlanIds.push(activeRes.body.plan.id, inactiveRes.body.plan.id);

    const listRes = await api.get('/api/plans/all').set(manager.headers);
    expect(listRes.status).toBe(200);
    const ids = listRes.body.plans.map((p) => p.id);
    expect(ids).toContain(activeRes.body.plan.id);
    expect(ids).toContain(inactiveRes.body.plan.id);
  });

  it('CP-12: Bloqueo al eliminar plan con membresías asociadas (409)', async () => {
    await cleanupPlanByName('Plan Bloqueo');
    const createRes = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: 'Plan Bloqueo',
        description: 'Plan en uso por un cliente',
        price: 80,
        duration_days: 30,
        nivel_clases: 'ninguna',
        is_active: true,
      });
    expect(createRes.status).toBe(201);
    const planId = createRes.body.plan.id;
    createdPlanIds.push(planId);

    await pool.query(
      `INSERT INTO memberships (id, user_id, plan_id, start_date, end_date, status)
       VALUES ($1, $2, $3, CURRENT_DATE, CURRENT_DATE + 29, 'ACTIVE')`,
      [`MEM-HU008-DEL-${Date.now()}`, client.user.id, planId]
    );

    const delRes = await api.delete(`/api/plans/${planId}`).set(manager.headers);
    expect(delRes.status).toBe(409);
    expect(delRes.body.error).toMatch(/desactivarlo/i);
  });

  it('CP-13: Bloqueo al editar condiciones de plan con membresía activa (409/200)', async () => {
    await cleanupPlanByName('Plan Bloqueo Edit');
    const createRes = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: 'Plan Bloqueo Edit',
        description: 'Plan con suscriptor activo',
        price: 120,
        duration_days: 30,
        nivel_clases: 'ninguna',
        is_active: true,
      });
    expect(createRes.status).toBe(201);
    const planId = createRes.body.plan.id;
    createdPlanIds.push(planId);

    await pool.query(
      `INSERT INTO memberships (id, user_id, plan_id, start_date, end_date, status)
       VALUES ($1, $2, $3, CURRENT_DATE, CURRENT_DATE + 29, 'ACTIVE')`,
      [`MEM-HU008-EDT-${Date.now()}`, client.user.id, planId]
    );

    const blockedEdit = await api
      .patch(`/api/plans/${planId}`)
      .set(manager.headers)
      .send({ price: 150 });
    expect(blockedEdit.status).toBe(409);

    const toggleState = await api
      .patch(`/api/plans/${planId}`)
      .set(manager.headers)
      .send({ is_active: false });
    expect(toggleState.status).toBe(200);
    expect(toggleState.body.plan.is_active).toBe(false);
  });
});
