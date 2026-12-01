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

describe('HU-008 - Gestión de planes de membresía (CP-01 a CP-19)', () => {
  let manager;
  let client;
  const createdPlanIds = [];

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
      await pool.query('DELETE FROM plans WHERE id = $1', [planId]).catch(() => {});
    }
  });

  afterAll(async () => {
    await deleteTestUser(client?.user?.id);
    await closeDb();
  });

  it('CP-01: MANAGER crea un plan válido y aparece en el listado administrativo (201)', async () => {
    const payload = {
      name: `Plan HU008 ${Date.now()}`,
      description: 'Acceso completo a máquinas y pesas',
      price: 90,
      duration_days: 30,
      nivel_clases: 'basicas',
      is_active: true,
    };

    expect(createPlanSchema.safeParse(payload).success).toBe(true);

    const res = await api
      .post('/api/plans')
      .set(manager.headers)
      .send(payload);

    expect(res.status).toBe(201);
    expect(res.body.plan).toBeDefined();
    expect(res.body.plan.name).toBe(payload.name);
    expect(Number(res.body.plan.price)).toBe(90);
    expect(res.body.plan.duration_days).toBe(30);
    expect(res.body.plan.nivel_clases).toBe('basicas');
    expect(res.body.plan.is_active).toBe(true);

    createdPlanIds.push(res.body.plan.id);

    const listRes = await api.get('/api/plans/all').set(manager.headers);
    expect(listRes.status).toBe(200);
    expect(listRes.body.plans.some((p) => p.id === res.body.plan.id)).toBe(true);
  });

  it('CP-02: Rechaza campos obligatorios vacíos o faltantes (400)', async () => {
    const emptyPayload = {
      name: '   ',
      description: '',
      price: 50,
      duration_days: 30,
    };
    expect(createPlanSchema.safeParse(emptyPayload).success).toBe(false);

    const res = await api
      .post('/api/plans')
      .set(manager.headers)
      .send(emptyPayload);

    expect(res.status).toBe(400);
    expect(res.body.error).toBeTruthy();
  });

  it('CP-03: Rechaza precio menor al mínimo (S/ 6), negativo, con decimales o tipo inválido (400)', async () => {
    const invalidPrices = [5, -10, 19.5, '90'];

    for (const badPrice of invalidPrices) {
      const payload = {
        name: `Plan Precio Invalido ${Date.now()}`,
        description: 'Plan con precio inválido',
        price: badPrice,
        duration_days: 30,
      };
      expect(createPlanSchema.safeParse(payload).success).toBe(false);

      const res = await api
        .post('/api/plans')
        .set(manager.headers)
        .send(payload);

      expect(res.status).toBe(400);
      expect(res.body.error).toBeTruthy();
    }
  });

  it('CP-04: Rechaza duración en días negativa, cero o mayor al límite de 3650 días (400)', async () => {
    const invalidDurations = [0, -15, 3651, 30.5];

    for (const badDuration of invalidDurations) {
      const payload = {
        name: `Plan Duracion Invalida ${Date.now()}`,
        description: 'Plan con duración inválida',
        price: 60,
        duration_days: badDuration,
      };
      expect(createPlanSchema.safeParse(payload).success).toBe(false);

      const res = await api
        .post('/api/plans')
        .set(manager.headers)
        .send(payload);

      expect(res.status).toBe(400);
      expect(res.body.error).toBeTruthy();
    }
  });

  it('CP-05: Rechaza nivel_clases inexistente fuera del enum permitido (400)', async () => {
    const payload = {
      name: `Plan Nivel Invalido ${Date.now()}`,
      description: 'Plan con nivel de clases no permitido',
      price: 80,
      duration_days: 30,
      nivel_clases: 'vip_ultra',
    };
    expect(createPlanSchema.safeParse(payload).success).toBe(false);

    const res = await api
      .post('/api/plans')
      .set(manager.headers)
      .send(payload);

    expect(res.status).toBe(400);
    expect(res.body.error).toBeTruthy();
  });

  it('CP-06: Rechaza crear un plan con nombre duplicado (409)', async () => {
    const uniqueName = `Plan Duplicado ${Date.now()}`;
    const first = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: uniqueName,
        description: 'Primer plan',
        price: 80,
        duration_days: 30,
      });

    expect(first.status).toBe(201);
    createdPlanIds.push(first.body.plan.id);

    const duplicate = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: uniqueName,
        description: 'Segundo plan con mismo nombre',
        price: 100,
        duration_days: 60,
      });

    expect(duplicate.status).toBe(409);
  });

  it('CP-07: MANAGER edita precio, nivel_clases y desactiva un plan existente (200)', async () => {
    const created = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: `Plan Editable ${Date.now()}`,
        description: 'Plan para editar',
        price: 70,
        duration_days: 30,
        nivel_clases: 'ninguna',
        is_active: true,
      });

    expect(created.status).toBe(201);
    const planId = created.body.plan.id;
    createdPlanIds.push(planId);

    const updated = await api
      .patch(`/api/plans/${planId}`)
      .set(manager.headers)
      .send({
        price: 110,
        nivel_clases: 'todas',
        is_active: false,
      });

    expect(updated.status).toBe(200);
    expect(Number(updated.body.plan.price)).toBe(110);
    expect(updated.body.plan.nivel_clases).toBe('todas');
    expect(updated.body.plan.is_active).toBe(false);
  });

  it('CP-08: Rechaza actualización con cuerpo vacío o nivel_clases inválido (400)', async () => {
    const created = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: `Plan Patch Invalido ${Date.now()}`,
        description: 'Plan para probar PATCH inválido',
        price: 75,
        duration_days: 30,
      });

    expect(created.status).toBe(201);
    const planId = created.body.plan.id;
    createdPlanIds.push(planId);

    expect(updatePlanSchema.safeParse({}).success).toBe(false);

    const emptyPatch = await api
      .patch(`/api/plans/${planId}`)
      .set(manager.headers)
      .send({});
    expect(emptyPatch.status).toBe(400);

    const badNivelPatch = await api
      .patch(`/api/plans/${planId}`)
      .set(manager.headers)
      .send({ nivel_clases: 'inexistente' });
    expect(badNivelPatch.status).toBe(400);
  });

  it('CP-09: MANAGER elimina un plan existente y desaparece del listado (200/204)', async () => {
    const created = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: `Plan Eliminable ${Date.now()}`,
        description: 'Plan para eliminar',
        price: 55,
        duration_days: 15,
      });

    expect(created.status).toBe(201);
    const planId = created.body.plan.id;

    const delRes = await api
      .delete(`/api/plans/${planId}`)
      .set(manager.headers);
    expect([200, 204]).toContain(delRes.status);

    const getRes = await api.get(`/api/plans/${planId}`);
    expect(getRes.status).toBe(404);
  });

  it('CP-10: Rechaza acceso sin autenticación en rutas administrativas (401)', async () => {
    const listUnauth = await api.get('/api/plans/all');
    expect(listUnauth.status).toBe(401);

    const createUnauth = await api.post('/api/plans').send({
      name: `Plan Sin Auth ${Date.now()}`,
      description: 'Sin token',
      price: 50,
      duration_days: 30,
    });
    expect(createUnauth.status).toBe(401);

    const patchUnauth = await api.patch('/api/plans/PLN-TEST').send({ price: 90 });
    expect(patchUnauth.status).toBe(401);
  });

  it('CP-11: CLIENT no tiene permisos para listar admin, crear ni editar planes (403)', async () => {
    const listAdminRes = await api.get('/api/plans/all').set(client.headers);
    expect(listAdminRes.status).toBe(403);

    const createRes = await api
      .post('/api/plans')
      .set(client.headers)
      .send({
        name: `Plan No Autorizado ${Date.now()}`,
        description: 'Intento de cliente',
        price: 50,
        duration_days: 30,
      });
    expect(createRes.status).toBe(403);

    const patchRes = await api
      .patch('/api/plans/PLN-TEST')
      .set(client.headers)
      .send({ price: 90 });
    expect(patchRes.status).toBe(403);
  });

  it('CP-12: Devuelve 404 al editar o eliminar un plan inexistente', async () => {
    const patchRes = await api
      .patch('/api/plans/PLN-NO-EXISTE')
      .set(manager.headers)
      .send({ price: 95 });
    expect(patchRes.status).toBe(404);

    const deleteRes = await api
      .delete('/api/plans/PLN-NO-EXISTE')
      .set(manager.headers);
    expect(deleteRes.status).toBe(404);
  });

  it('CP-13: Si se omiten nivel_clases e is_active, aplica valores por defecto (ninguna y true)', async () => {
    const payload = {
      name: `Plan Defaults ${Date.now()}`,
      description: 'Plan sin campos opcionales',
      price: 50,
      duration_days: 30,
    };

    const res = await api
      .post('/api/plans')
      .set(manager.headers)
      .send(payload);

    expect(res.status).toBe(201);
    expect(res.body.plan.nivel_clases).toBe('ninguna');
    expect(res.body.plan.is_active).toBe(true);
    createdPlanIds.push(res.body.plan.id);
  });

  it('CP-14: Acepta valores límite válidos exactos (precio mínimo S/ 6, duración 1 y 3650 días) (201)', async () => {
    const minBoundary = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: `Plan Borde Min ${Date.now()}`,
        description: 'Precio mínimo y duración mínima',
        price: 6,
        duration_days: 1,
      });

    expect(minBoundary.status).toBe(201);
    expect(Number(minBoundary.body.plan.price)).toBe(6);
    expect(minBoundary.body.plan.duration_days).toBe(1);
    createdPlanIds.push(minBoundary.body.plan.id);

    const maxBoundary = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: `Plan Borde Max ${Date.now()}`,
        description: 'Duración máxima permitida',
        price: 100,
        duration_days: 3650,
      });

    expect(maxBoundary.status).toBe(201);
    expect(maxBoundary.body.plan.duration_days).toBe(3650);
    createdPlanIds.push(maxBoundary.body.plan.id);
  });

  it('CP-15: Normaliza espacios con trim y rechaza longitudes mayores a 255/1000 caracteres (400)', async () => {
    const rawName = `  Plan Con Espacios ${Date.now()}  `;
    const trimmedRes = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: rawName,
        description: '  Descripción recortada  ',
        price: 45,
        duration_days: 30,
      });

    expect(trimmedRes.status).toBe(201);
    expect(trimmedRes.body.plan.name).toBe(rawName.trim());
    expect(trimmedRes.body.plan.description).toBe('Descripción recortada');
    createdPlanIds.push(trimmedRes.body.plan.id);

    const tooLongName = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: 'A'.repeat(256),
        description: 'Descripción válida',
        price: 50,
        duration_days: 30,
      });
    expect(tooLongName.status).toBe(400);

    const tooLongDesc = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: `Plan Desc Larga ${Date.now()}`,
        description: 'D'.repeat(1001),
        price: 50,
        duration_days: 30,
      });
    expect(tooLongDesc.status).toBe(400);
  });

  it('CP-16: Valida permisos en DELETE (401/403) y rechaza renombrar a un nombre duplicado en PATCH (409)', async () => {
    const unauthDel = await api.delete('/api/plans/PLN-TEST');
    expect(unauthDel.status).toBe(401);

    const forbiddenDel = await api.delete('/api/plans/PLN-TEST').set(client.headers);
    expect(forbiddenDel.status).toBe(403);

    const planA = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: `Plan A ${Date.now()}`,
        description: 'Plan A',
        price: 50,
        duration_days: 30,
      });
    expect(planA.status).toBe(201);
    createdPlanIds.push(planA.body.plan.id);

    const planB = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: `Plan B ${Date.now()}`,
        description: 'Plan B',
        price: 60,
        duration_days: 30,
      });
    expect(planB.status).toBe(201);
    createdPlanIds.push(planB.body.plan.id);

    const renameDup = await api
      .patch(`/api/plans/${planB.body.plan.id}`)
      .set(manager.headers)
      .send({ name: planA.body.plan.name });
    expect(renameDup.status).toBe(409);
  });

  it('CP-17: MANAGER consulta GET /api/plans/all y ve tanto planes activos como desactivados (200)', async () => {
    const activePlan = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: `Plan Admin Activo ${Date.now()}`,
        description: 'Plan activo',
        price: 60,
        duration_days: 30,
        is_active: true,
      });
    expect(activePlan.status).toBe(201);
    createdPlanIds.push(activePlan.body.plan.id);

    const inactivePlan = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: `Plan Admin Inactivo ${Date.now()}`,
        description: 'Plan desactivado',
        price: 70,
        duration_days: 30,
        is_active: false,
      });
    expect(inactivePlan.status).toBe(201);
    createdPlanIds.push(inactivePlan.body.plan.id);

    const res = await api.get('/api/plans/all').set(manager.headers);
    expect(res.status).toBe(200);
    expect(res.body.plans.some((p) => p.id === activePlan.body.plan.id && p.is_active === true)).toBe(true);
    expect(res.body.plans.some((p) => p.id === inactivePlan.body.plan.id && p.is_active === false)).toBe(true);
  });

  it('CP-18: Rechaza eliminar un plan que ya tiene membresías asociadas (409)', async () => {
    const planRes = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: `Plan Con Membresia ${Date.now()}`,
        description: 'Plan en uso por un cliente',
        price: 80,
        duration_days: 30,
        is_active: true,
      });
    expect(planRes.status).toBe(201);
    const planId = planRes.body.plan.id;
    createdPlanIds.push(planId);

    const memRes = await api
      .post('/api/memberships')
      .set(manager.headers)
      .send({
        user_id: client.user.id,
        plan_id: planId,
      });
    expect(memRes.status).toBe(201);

    const delRes = await api.delete(`/api/plans/${planId}`).set(manager.headers);
    expect(delRes.status).toBe(409);
    expect(delRes.body.error).toMatch(/membresías asociadas/i);

    await pool.query('DELETE FROM memberships WHERE id = $1', [memRes.body.membership.id]);
  });

  it('CP-19: Rechaza editar condiciones de un plan con membresía activa (409), pero permite activarlo o desactivarlo (200)', async () => {
    const planName = `Plan Activo Protegido ${Date.now()}`;
    const planRes = await api
      .post('/api/plans')
      .set(manager.headers)
      .send({
        name: planName,
        description: 'Plan con suscriptor activo',
        price: 120,
        duration_days: 30,
        nivel_clases: 'basicas',
        is_active: true,
      });
    expect(planRes.status).toBe(201);
    const planId = planRes.body.plan.id;
    createdPlanIds.push(planId);

    const memRes = await api
      .post('/api/memberships')
      .set(manager.headers)
      .send({ user_id: client.user.id, plan_id: planId });
    expect(memRes.status).toBe(201);

    const editPrice = await api
      .patch(`/api/plans/${planId}`)
      .set(manager.headers)
      .send({
        name: planName,
        description: 'Plan con suscriptor activo',
        price: 150,
        duration_days: 30,
        nivel_clases: 'basicas',
        is_active: true,
      });
    expect(editPrice.status).toBe(409);
    expect(editPrice.body.error).toMatch(/clientes inscritos/i);

    const deactivate = await api
      .patch(`/api/plans/${planId}`)
      .set(manager.headers)
      .send({
        name: planName,
        description: 'Plan con suscriptor activo',
        price: 120,
        duration_days: 30,
        nivel_clases: 'basicas',
        is_active: false,
      });
    expect(deactivate.status).toBe(200);
    expect(deactivate.body.plan.is_active).toBe(false);

    await pool.query('DELETE FROM memberships WHERE id = $1', [memRes.body.membership.id]);
  });
});
