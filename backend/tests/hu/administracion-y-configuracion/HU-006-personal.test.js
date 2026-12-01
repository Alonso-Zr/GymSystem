import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomInt, randomUUID } from 'node:crypto';

import {
  api,
  getManagerAuth,
  createTestClientUser,
  deleteTestUser,
  closeDb,
} from '../../helpers.js';

describe('HU-006 - Gestión de personal', () => {

  let manager;
  let client;
  let receptionist;

  const createdIds = new Set();
  const usersUrl = '/api/users';

  const staffData = (changes = {}) => ({
    first_name: 'Diego',
    last_name: 'Ramirez Lopez',
    tipo_documento: 'dni',
    numero_documento: String(randomInt(10000000, 100000000)),
    email: `hu006-${randomUUID()}@gymtest.com`,
    password: 'TestGym123!',
    phone: '900000005',
    date_of_birth: '1995-04-12',
    role: 'RECEPTIONIST',
    ...changes,
  });

  const register = async (data, headers = manager.headers) => {
    const res = await api
      .post(usersUrl)
      .set(headers)
      .send(data);

    if (res.body.user?.id) {
      createdIds.add(res.body.user.id);
    }

    return res;
  };

  const createStaff = async (changes = {}) => {
    const data = staffData(changes);
    const res = await register(data);

    expect(res.status).toBe(201);
    expect(res.body.user.id).toBeDefined();

    return {
      data,
      user: res.body.user,
    };
  };

  const detail = (id, headers = manager.headers) =>
    api.get(`${usersUrl}/${id}`).set(headers);

  const update = (id, changes, headers = manager.headers) =>
    api.patch(`${usersUrl}/${id}`)
      .set(headers)
      .send(changes);

  const login = (data) =>
    api.post('/api/auth/login').send({
      email: data.email,
      password: data.password,
    });

  const authHeaders = (token) => ({
    Authorization: `Bearer ${token}`,
  });

  // PREPARACIÓN Y LIMPIEZA
  beforeAll(async () => {

    manager = await getManagerAuth();

    client = await createTestClientUser();

    if (client.user?.id) {
      createdIds.add(client.user.id);
    }

    expect(client.token).toBeTruthy();

    const { user, data } = await createStaff();

    const session = await login(data);

    expect(session.status).toBe(200);
    expect(session.body.access_token).toBeTruthy();

    receptionist = {
      user,
      data,
      headers: authHeaders(session.body.access_token),
    };

  });

  afterAll(async () => {

    for (const id of createdIds) {
      await deleteTestUser(id);
    }

    await closeDb();

  });

  // AUTENTICACIÓN Y PERMISOS
  describe('Autenticación y permisos', () => {

    it('Rechaza consultas y registros sin autenticación (401)', async () => {

      const list = await api.get(usersUrl);

      expect(list.status).toBe(401);

      const creation = await register(staffData(), {});

      expect(creation.status).toBe(401);

    });

    it('Impide al cliente consultar y registrar personal (403)', async () => {

      const list = await api
        .get(usersUrl)
        .set(client.headers);

      expect(list.status).toBe(403);

      const creation = await register(
        staffData(),
        client.headers
      );

      expect(creation.status).toBe(403);

    });

    it.each([
      'RECEPTIONIST',
      'MANAGER',
    ])('Impide al recepcionista registrar el rol %s (403)', async (role) => {

      const res = await register(
        staffData({ role }),
        receptionist.headers
      );

      expect(res.status).toBe(403);

    });

    it('El recepcionista únicamente puede listar clientes (200)', async () => {

      const res = await api
        .get(usersUrl)
        .set(receptionist.headers);

      expect(res.status).toBe(200);

      expect(res.body.users).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: client.user.id,
            role: 'CLIENT',
          }),
        ])
      );

      expect(
        res.body.users.every(u => u.role === 'CLIENT')
      ).toBe(true);

      expect(
        res.body.users.some(u => u.id === receptionist.user.id)
      ).toBe(false);

    });

    it('Impide consultar o modificar otro integrante del personal sin permisos (403)', async () => {

      const { user } = await createStaff();

      for (const headers of [
        client.headers,
        receptionist.headers,
      ]) {

        const read = await detail(user.id, headers);

        expect(read.status).toBe(403);

        const edit = await update(
          user.id,
          { first_name: 'Nombre Alterado' },
          headers
        );

        expect(edit.status).toBe(403);

      }

      const saved = await detail(user.id);

      expect(saved.status).toBe(200);
      expect(saved.body.user.first_name).toBe('Diego');

    });

    it('Impide al recepcionista asignarse privilegios de gerente (403)', async () => {

      const res = await update(
        receptionist.user.id,
        { role: 'MANAGER' },
        receptionist.headers
      );

      expect(res.status).toBe(403);

      const saved = await detail(receptionist.user.id);

      expect(saved.status).toBe(200);
      expect(saved.body.user.role).toBe('RECEPTIONIST');

    });

    it('Impide al gerente cambiar su propio rol o desactivar su cuenta (403)', async () => {

      // Utilizamos un gerente temporal, no Genesis Manager.
      const { user, data } = await createStaff({
        role: 'MANAGER',
      });

      const session = await login(data);

      expect(session.status).toBe(200);

      const headers = authHeaders(session.body.access_token);

      const roleChange = await update(
        user.id,
        { role: 'RECEPTIONIST' },
        headers
      );

      expect(roleChange.status).toBe(403);

      const deactivation = await update(
        user.id,
        { is_active: false },
        headers
      );

      expect(deactivation.status).toBe(403);

      const saved = await detail(user.id);

      expect(saved.status).toBe(200);

      expect(saved.body.user).toMatchObject({
        role: 'MANAGER',
        is_active: true,
      });

    });

  });

  // REGISTRO Y CONSULTA DE PERSONAL
  describe('Registro y consulta de personal', () => {

    it.each([
      'RECEPTIONIST',
      'MANAGER',
    ])('Registra correctamente personal con rol %s (201)', async (role) => {

      const { user, data } = await createStaff({ role });

      const expected = {
        email: data.email,
        first_name: data.first_name,
        last_name: data.last_name,
        tipo_documento: data.tipo_documento,
        numero_documento: data.numero_documento,
        phone: data.phone,
        date_of_birth: data.date_of_birth,
        role,
        is_active: true,
      };

      expect(user).toMatchObject(expected);

      const saved = await detail(user.id);

      expect(saved.status).toBe(200);

      expect(saved.body.user).toMatchObject({
        id: user.id,
        ...expected,
      });

    });

    it('Registra personal sin teléfono (201)', async () => {

      const { user } = await createStaff({
        phone: undefined,
      });

      expect(user.phone).toBeNull();

      const saved = await detail(user.id);

      expect(saved.status).toBe(200);
      expect(saved.body.user.phone).toBeNull();

    });

    it('El gerente puede consultar personal con distintos roles (200)', async () => {

      const { user: first } = await createStaff({
        role: 'RECEPTIONIST',
      });

      const { user: second } = await createStaff({
        first_name: 'Camila',
        role: 'MANAGER',
      });

      const res = await api
        .get(usersUrl)
        .set(manager.headers);

      expect(res.status).toBe(200);

      expect(res.body.users).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: first.id,
            role: 'RECEPTIONIST',
          }),
          expect.objectContaining({
            id: second.id,
            role: 'MANAGER',
          }),
        ])
      );

    });

  });

  // VALIDACIONES DE REGISTRO
  describe('Validaciones de registro', () => {

    it.each([
      ['nombre vacío', 'first_name', ''],
      ['apellido vacío', 'last_name', ''],
      ['DNI inválido', 'numero_documento', '1234567'],
      ['correo inválido', 'email', 'sebastian@'],
      ['contraseña corta', 'password', 'Test123'],
      ['menor de edad', 'date_of_birth', `${new Date().getFullYear() - 10}-08-15`],
      ['rol inexistente', 'role', 'SUPERADMIN'],
      ['teléfono inválido', 'phone', '800000005'],

    ])('Rechaza %s (400)', async (_name, field, value) => {

      const res = await register(
        staffData({
          [field]: value,
        })
      );

      expect(res.status).toBe(400);

      expect(res.body.details).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ field }),
        ])
      );

    });

    it('Rechaza un correo duplicado (409)', async () => {

      const { user } = await createStaff();

      const res = await register(
        staffData({
          email: user.email,
        })
      );

      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/correo/i);

    });

    it('Rechaza un documento duplicado (409)', async () => {

      const { user } = await createStaff();

      const res = await register(
        staffData({
          numero_documento: user.numero_documento,
        })
      );

      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/documento/i);

    });

  });

  // EDICIÓN, ROLES Y ESTADOS
  describe('Edición, roles y estados', () => {

    it('Actualiza nombres, apellidos y teléfono y verifica persistencia (200)', async () => {

      const { user } = await createStaff();

      const changes = {
        first_name: 'Diego Andres',
        last_name: 'Ramirez Torres',
        phone: '900000007',
      };

      const res = await update(user.id, changes);

      expect(res.status).toBe(200);

      expect(res.body.user).toMatchObject({
        id: user.id,
        role: 'RECEPTIONIST',
        ...changes,
      });

      const saved = await detail(user.id);

      expect(saved.status).toBe(200);
      expect(saved.body.user).toMatchObject(changes);

    });

    it('Rechaza datos inválidos durante la edición (400)', async () => {

      const { user } = await createStaff();

      const res = await update(user.id, {
        first_name: '',
      });

      expect(res.status).toBe(400);

      const saved = await detail(user.id);

      expect(saved.status).toBe(200);
      expect(saved.body.user.first_name).toBe('Diego');

    });

    it('Rechaza un DNI duplicado durante la edición (409)', async () => {

      const { user: first } = await createStaff();
      const { user: second } = await createStaff();

      const res = await update(second.id, {
        numero_documento: first.numero_documento,
      });

      expect(res.status).toBe(409);

      const saved = await detail(second.id);

      expect(saved.status).toBe(200);

      expect(saved.body.user.numero_documento)
        .toBe(second.numero_documento);

    });

    it('Cambia el rol del personal y verifica sus permisos efectivos (200/403)', async () => {

      const { user, data } = await createStaff();

      const { user: target } = await createStaff();

      const session = await login(data);

      expect(session.status).toBe(200);

      const headers = authHeaders(session.body.access_token);

      // Inicialmente, el recepcionista no puede consultar
      // otro integrante del personal.
      const before = await detail(target.id, headers);

      expect(before.status).toBe(403);

      // Promover al recepcionista a gerente.
      const promotion = await update(user.id, {
        role: 'MANAGER',
      });

      expect(promotion.status).toBe(200);
      expect(promotion.body.user.role).toBe('MANAGER');

      const promoted = await detail(user.id);

      expect(promoted.status).toBe(200);
      expect(promoted.body.user.role).toBe('MANAGER');

      // Verificar que los permisos realmente cambiaron.
      const allowed = await detail(target.id, headers);

      expect(allowed.status).toBe(200);
      expect(allowed.body.user.id).toBe(target.id);

      // Restaurar el rol original.
      const restoration = await update(user.id, {
        role: 'RECEPTIONIST',
      });

      expect(restoration.status).toBe(200);
      expect(restoration.body.user.role).toBe('RECEPTIONIST');

      const saved = await detail(user.id);

      expect(saved.status).toBe(200);
      expect(saved.body.user.role).toBe('RECEPTIONIST');

      // Verificar que perdió los privilegios de gerente.
      const denied = await detail(target.id, headers);

      expect(denied.status).toBe(403);

    });

    it('Desactiva y reactiva una cuenta del personal y verifica su acceso (200/403)', async () => {

      const { user, data } = await createStaff();

      // Verificar que inicialmente puede iniciar sesión.
      const initialSession = await login(data);

      expect(initialSession.status).toBe(200);

      const headers = authHeaders(
        initialSession.body.access_token
      );

      // Desactivar la cuenta.
      const off = await update(user.id, {
        is_active: false,
      });

      expect(off.status).toBe(200);
      expect(off.body.user.is_active).toBe(false);

      const inactive = await detail(user.id);

      expect(inactive.status).toBe(200);
      expect(inactive.body.user.is_active).toBe(false);

      // La cuenta inactiva no puede iniciar sesión.
      const blockedLogin = await login(data);

      expect(blockedLogin.status).toBe(403);

      // Tampoco puede utilizar una sesión anterior.
      const blockedSession = await api
        .get('/api/auth/me')
        .set(headers);

      expect(blockedSession.status).toBe(403);

      // Reactivar la cuenta.
      const on = await update(user.id, {
        is_active: true,
      });

      expect(on.status).toBe(200);
      expect(on.body.user.is_active).toBe(true);

      const active = await detail(user.id);

      expect(active.status).toBe(200);
      expect(active.body.user.is_active).toBe(true);

      // Verificar que puede iniciar sesión nuevamente.
      const restoredSession = await login(data);

      expect(restoredSession.status).toBe(200);

      expect(restoredSession.body.user).toMatchObject({
        id: user.id,
        role: 'RECEPTIONIST',
        is_active: true,
      });

    });

  });

});
