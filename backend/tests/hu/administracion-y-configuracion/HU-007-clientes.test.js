import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomInt, randomUUID } from 'node:crypto';

import {
  api,
  getManagerAuth,
  createTestClientUser,
  deleteTestUser,
  closeDb,
} from '../../helpers.js';

import { pool } from '../../../src/db/index.js';


describe('HU-007 - Consultar y filtrar clientes', () => {

  let manager;
  let receptionist;
  let activeClient;
  let expiredClient;
  let newClient;
  let plan;

  const createdIds = new Set();

  const usersUrl = '/api/users';
  const membershipsUrl = '/api/memberships';

  // Crear clientes independientes de los datos demo.
  const createClient = async () => {
    const client = await createTestClientUser(
      `hu007-${randomUUID()}@gymtest.com`
    );

    createdIds.add(client.user.id);

    expect(client.token).toBeTruthy();

    return client;
  };

  const getHeaders = (role) =>
    role === 'MANAGER'
      ? manager.headers
      : receptionist.headers;

  const membershipHistory = (userId, headers) =>
    api.get(membershipsUrl)
      .query({ user_id: userId })
      .set(headers);

  // ==========================================
  // PREPARACIÓN Y LIMPIEZA
  // ==========================================

  beforeAll(async () => {

    manager = await getManagerAuth();

    // Cliente con membresía activa e historial.
    activeClient = await createClient();

    // Cliente con membresía vencida.
    expiredClient = await createClient();

    // Cliente sin membresías.
    newClient = await createClient();

    // Crear recepcionista temporal.
    const staff = {
      first_name: 'Recepcionista',
      last_name: 'Pruebas',
      tipo_documento: 'dni',
      numero_documento: String(
        randomInt(10000000, 100000000)
      ),
      email: `hu007-${randomUUID()}@gymtest.com`,
      password: 'TestGym123!',
      phone: '900000009',
      date_of_birth: '1995-05-15',
      role: 'RECEPTIONIST',
    };

    const staffRes = await api.post(usersUrl)
      .set(manager.headers)
      .send(staff);

    if (staffRes.body.user?.id) {
      createdIds.add(staffRes.body.user.id);
    }

    expect(staffRes.status).toBe(201);

    const session = await api.post('/api/auth/login')
      .send({
        email: staff.email,
        password: staff.password,
      });

    expect(session.status).toBe(200);
    expect(session.body.access_token).toBeTruthy();

    receptionist = {
      user: staffRes.body.user,
      headers: {
        Authorization: `Bearer ${session.body.access_token}`,
      },
    };

    // Crear un plan temporal.
    const planRes = await api.post('/api/plans')
      .set(manager.headers)
      .send({
        name: `Plan HU007 ${randomUUID()}`,
        description: 'Plan exclusivo para pruebas HU-007',
        price: 100,
        duration_days: 30,
        is_active: true,
      });

    plan = planRes.body.plan;

    expect(planRes.status).toBe(201);
    expect(plan?.id).toBeTruthy();

    // Crear datos de membresías para cada escenario.
    // Las fechas son relativas a la fecha actual de Perú.
    await pool.query(`
      INSERT INTO memberships
        (id, user_id, plan_id, start_date, end_date, status)
      VALUES
        (
          $1, $4, $6,
          (now() AT TIME ZONE 'America/Lima')::date,
          (now() AT TIME ZONE 'America/Lima')::date + 29,
          'ACTIVE'
        ),
        (
          $2, $4, $6,
          (now() AT TIME ZONE 'America/Lima')::date - 60,
          (now() AT TIME ZONE 'America/Lima')::date - 31,
          'EXPIRED'
        ),
        (
          $3, $5, $6,
          (now() AT TIME ZONE 'America/Lima')::date - 40,
          (now() AT TIME ZONE 'America/Lima')::date - 11,
          'EXPIRED'
        )
    `, [
      `MEM-${randomUUID().slice(0, 18)}`,
      `MEM-${randomUUID().slice(0, 18)}`,
      `MEM-${randomUUID().slice(0, 18)}`,
      activeClient.user.id,
      expiredClient.user.id,
      plan.id,
    ]);

  }, 30000);

  afterAll(async () => {

    try {

      if (plan?.id) {

        await pool.query(
          'DELETE FROM memberships WHERE plan_id = $1',
          [plan.id]
        );

        await pool.query(
          'DELETE FROM plans WHERE id = $1',
          [plan.id]
        );

      }

      for (const id of createdIds) {
        await deleteTestUser(id);
      }

    } finally {
      await closeDb();
    }

  }, 30000);

  // ==========================================
  // AUTENTICACIÓN Y PERMISOS
  // ==========================================

  describe('Autenticación y permisos', () => {

    it('Rechaza consultas sin autenticación (401)', async () => {

      const list = await api.get(usersUrl);

      expect(list.status).toBe(401);

      const detail = await api.get(
        `${usersUrl}/${activeClient.user.id}`
      );

      expect(detail.status).toBe(401);

      const history = await api.get(membershipsUrl);

      expect(history.status).toBe(401);

      const search = await api.get(`${usersUrl}/search`)
        .query({ q: activeClient.dni });

      expect(search.status).toBe(401);

    });

    it('Impide al cliente acceder al listado administrativo (403)', async () => {

      const res = await api.get(usersUrl)
        .set(newClient.headers);

      expect(res.status).toBe(403);

    });

    it('Impide al cliente consultar el perfil de otro cliente (403)', async () => {

      const res = await api
        .get(`${usersUrl}/${activeClient.user.id}`)
        .set(newClient.headers);

      expect(res.status).toBe(403);

    });

    it('Impide al cliente consultar el historial administrativo (403)', async () => {

      const res = await membershipHistory(
        activeClient.user.id,
        newClient.headers
      );

      expect(res.status).toBe(403);

    });

    it('Impide al cliente utilizar la búsqueda administrativa (403)', async () => {

      const res = await api.get(`${usersUrl}/search`)
        .query({ q: activeClient.dni })
        .set(newClient.headers);

      expect(res.status).toBe(403);

    });

  });

  // ==========================================
  // LISTADO Y CONSULTA DE CLIENTES
  // ==========================================

  describe('Listado y consulta de clientes', () => {

    it.each([
      'MANAGER',
      'RECEPTIONIST',
    ])('Permite listar clientes al rol %s (200)', async (role) => {

      const res = await api.get(usersUrl)
        .set(getHeaders(role));

      expect(res.status).toBe(200);

      const clients = res.body.users.filter(
        user => user.role === 'CLIENT'
      );

      expect(clients).toEqual(expect.arrayContaining([
        expect.objectContaining({
          id: activeClient.user.id,
          role: 'CLIENT',
        }),
        expect.objectContaining({
          id: expiredClient.user.id,
          role: 'CLIENT',
        }),
        expect.objectContaining({
          id: newClient.user.id,
          role: 'CLIENT',
        }),
      ]));

    });

    it('El recepcionista solo recibe usuarios con rol CLIENT (200)', async () => {

      const res = await api.get(usersUrl)
        .set(receptionist.headers);

      expect(res.status).toBe(200);
      expect(res.body.users.length).toBeGreaterThan(0);

      expect(
        res.body.users.every(user => user.role === 'CLIENT')
      ).toBe(true);

    });

    it.each([
      'MANAGER',
      'RECEPTIONIST',
    ])('Permite consultar el perfil de un cliente al rol %s (200)', async (role) => {

      const res = await api
        .get(`${usersUrl}/${activeClient.user.id}`)
        .set(getHeaders(role));

      expect(res.status).toBe(200);

      expect(res.body.user).toMatchObject({
        id: activeClient.user.id,
        email: activeClient.email,
        first_name: 'Test',
        last_name: 'Client',
        numero_documento: activeClient.dni,
        role: 'CLIENT',
      });

      // La respuesta no debe exponer credenciales.
      expect(res.body.user).not.toHaveProperty('password');
      expect(res.body.user).not.toHaveProperty('supabase_user_id');

    });

    it('Devuelve 404 al consultar un cliente inexistente', async () => {

      const res = await api
        .get(`${usersUrl}/USR-${randomUUID().slice(0, 18)}`)
        .set(manager.headers);

      expect(res.status).toBe(404);

    });

  });

  // ==========================================
  // BÚSQUEDA POR DOCUMENTO EN LA API
  // ==========================================

  describe('Búsqueda por documento', () => {

    it.each([
      'MANAGER',
      'RECEPTIONIST',
    ])('Permite buscar un cliente por DNI al rol %s (200)', async (role) => {

      const res = await api.get(`${usersUrl}/search`)
        .query({ q: activeClient.dni })
        .set(getHeaders(role));

      expect(res.status).toBe(200);
      expect(res.body.users).toHaveLength(1);

      expect(res.body.users[0]).toMatchObject({
        id: activeClient.user.id,
        numero_documento: activeClient.dni,
        role: 'CLIENT',
      });

    });

    it('Devuelve una lista vacía si no hay coincidencias (200)', async () => {

      const res = await api.get(`${usersUrl}/search`)
        .query({ q: `NO-${randomUUID()}` })
        .set(manager.headers);

      expect(res.status).toBe(200);
      expect(res.body.users).toEqual([]);

    });

    it('Rechaza una búsqueda sin término (400)', async () => {

      const res = await api.get(`${usersUrl}/search`)
        .set(manager.headers);

      expect(res.status).toBe(400);

    });

    it('Rechaza una búsqueda con espacios en blanco (400)', async () => {

      const res = await api.get(`${usersUrl}/search`)
        .query({ q: '   ' })
        .set(manager.headers);

      expect(res.status).toBe(400);

    });

  });

  // ==========================================
  // HISTORIAL Y ESTADO DE MEMBRESÍAS
  // ==========================================

  describe('Historial y estado de membresías', () => {

    it.each([
      'MANAGER',
      'RECEPTIONIST',
    ])('Permite consultar el historial al rol %s (200)', async (role) => {

      const res = await membershipHistory(
        activeClient.user.id,
        getHeaders(role)
      );

      expect(res.status).toBe(200);
      expect(res.body.memberships).toHaveLength(2);

      expect(res.body.memberships).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            user_id: activeClient.user.id,
            plan_id: plan.id,
            plan_name: plan.name,
            status: 'ACTIVE',
          }),
          expect.objectContaining({
            user_id: activeClient.user.id,
            plan_id: plan.id,
            status: 'EXPIRED',
          }),
        ])
      );

      // No debe incluir membresías de otros clientes.
      expect(
        res.body.memberships.every(
          m => m.user_id === activeClient.user.id
        )
      ).toBe(true);

    });

    it('Devuelve las fechas de vigencia de la membresía activa (200)', async () => {

      const res = await membershipHistory(
        activeClient.user.id,
        manager.headers
      );

      expect(res.status).toBe(200);

      const active = res.body.memberships.find(
        m => m.status === 'ACTIVE'
      );

      expect(active).toBeDefined();
      expect(active.start_date).toBeTruthy();
      expect(active.end_date).toBeTruthy();

      expect(
        new Date(active.end_date).getTime()
      ).toBeGreaterThan(
        new Date(active.start_date).getTime()
      );

    });

    it('Identifica un cliente con membresía vencida y sin membresía activa (200)', async () => {

      const res = await membershipHistory(
        expiredClient.user.id,
        manager.headers
      );

      expect(res.status).toBe(200);
      expect(res.body.memberships).toHaveLength(1);

      expect(res.body.memberships[0].status)
        .toBe('EXPIRED');

      expect(
        res.body.memberships.some(
          m => m.status === 'ACTIVE'
        )
      ).toBe(false);

    });

    it('Devuelve un historial vacío para un cliente sin membresías (200)', async () => {

      const res = await membershipHistory(
        newClient.user.id,
        manager.headers
      );

      expect(res.status).toBe(200);
      expect(res.body.memberships).toEqual([]);

    });

    it('Proporciona los datos necesarios para distinguir clientes con y sin membresía activa (200)', async () => {

      const res = await api.get(membershipsUrl)
        .set(manager.headers);

      expect(res.status).toBe(200);

      const activeIds = new Set(
        res.body.memberships
          .filter(m => m.status === 'ACTIVE')
          .map(m => m.user_id)
      );

      expect(activeIds.has(activeClient.user.id)).toBe(true);
      expect(activeIds.has(expiredClient.user.id)).toBe(false);
      expect(activeIds.has(newClient.user.id)).toBe(false);

    });

    it('Impide al gerente y al recepcionista editar datos personales, rol, correo o contraseña de un cliente (403)', async () => {
      const targetId = activeClient.user.id;

      for (const actor of [manager, receptionist]) {
        const resData = await api
          .patch(`${usersUrl}/${targetId}`)
          .set(actor.headers)
          .send({ first_name: 'Editado', phone: '911223344' });
        expect(resData.status).toBe(403);

        const resRole = await api
          .patch(`${usersUrl}/${targetId}`)
          .set(actor.headers)
          .send({ role: 'RECEPTIONIST' });
        expect(resRole.status).toBe(403);

        const resEmail = await api
          .patch(`${usersUrl}/${targetId}/email`)
          .set(actor.headers)
          .send({ email: `blocked_${Date.now()}@gymtest.com` });
        expect(resEmail.status).toBe(403);

        const resPass = await api
          .patch(`${usersUrl}/${targetId}/password`)
          .set(actor.headers)
          .send({ new_password: 'NewPassword123!' });
        expect(resPass.status).toBe(403);
      }
    });

  });

});
