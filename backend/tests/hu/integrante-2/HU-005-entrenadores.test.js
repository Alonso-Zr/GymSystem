import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomInt, randomUUID } from 'node:crypto';
import {
  api, getManagerAuth, createTestClientUser, deleteTestUser, closeDb,
} from '../../helpers.js';

describe('HU-005 - Gestión de entrenadores', () => {
  let manager;
  let client;
  let receptionist;
  const createdIds = new Set();
  const usersUrl = '/api/users';

  const trainerData = (changes = {}) => ({
    first_name: 'Alejandro',
    last_name: 'Torres Garcia',
    tipo_documento: 'dni',
    numero_documento: String(randomInt(10000000, 100000000)),
    email: `hu005-${randomUUID()}@gymtest.com`,
    password: 'TestGym123!',
    specialty: 'Yoga',
    phone: '900000001',
    date_of_birth: '1995-05-15',
    role: 'TRAINER',
    ...changes,
  });

  const register = async (data, headers = manager.headers) => {
    const res = await api.post(usersUrl).set(headers).send(data);
    if (res.body.user?.id) createdIds.add(res.body.user.id);
    return res;
  };

  const createTrainer = async (changes = {}) => {
    const data = trainerData(changes);
    const res = await register(data);
    expect(res.status).toBe(201);
    expect(res.body.user.id).toBeDefined();
    return { data, user: res.body.user };
  };

  const detail = (id, headers = manager.headers) =>
    api.get(`${usersUrl}/${id}`).set(headers);

  const update = (id, changes, headers = manager.headers) =>
    api.patch(`${usersUrl}/${id}`).set(headers).send(changes);

  beforeAll(async () => {
    manager = await getManagerAuth();
    client = await createTestClientUser();

    if (client.user?.id) createdIds.add(client.user.id);

    expect(client.token).toBeTruthy();

    const data = trainerData({
      role: 'RECEPTIONIST',
      specialty: undefined
    });

    const res = await register(data);

    expect(res.status).toBe(201);

    const login = await api.post('/api/auth/login').send({
      email: data.email,
      password: data.password,
    });

    expect(login.status).toBe(200);
    expect(login.body.access_token).toBeTruthy();

    receptionist = {
      Authorization: `Bearer ${login.body.access_token}`
    };
  });

  afterAll(async () => {
    for (const id of createdIds) await deleteTestUser(id);
    await closeDb();
  });

  // AUTENTICACIÓN Y PERMISOS
  describe('Autenticación y permisos', () => {

    it('Rechaza el listado sin autenticación (401)', async () => {
      const res = await api.get(usersUrl);

      expect(res.status).toBe(401);
    });

    it('Rechaza el registro sin autenticación (401)', async () => {
      const res = await register(trainerData(), {});

      expect(res.status).toBe(401);
    });

    it('Impide al cliente consultar el listado (403)', async () => {
      const res = await api.get(usersUrl).set(client.headers);

      expect(res.status).toBe(403);
    });

    it('Impide al cliente registrar entrenadores (403)', async () => {
      const res = await register(trainerData(), client.headers);

      expect(res.status).toBe(403);
    });

    it('Impide al recepcionista registrar entrenadores (403)', async () => {
      const res = await register(trainerData(), receptionist);

      expect(res.status).toBe(403);
    });

    it('El listado del recepcionista no incluye entrenadores (200)', async () => {
      const { user } = await createTrainer();

      const res = await api.get(usersUrl).set(receptionist);

      expect(res.status).toBe(200);

      expect(res.body.users).toEqual(expect.arrayContaining([
        expect.objectContaining({
          id: client.user.id,
          role: 'CLIENT'
        }),
      ]));

      expect(res.body.users.some(u => u.id === user.id)).toBe(false);

      expect(res.body.users.every(u => u.role === 'CLIENT')).toBe(true);
    });

    it('Impide al cliente y al recepcionista consultar o editar otro entrenador (403)', async () => {
      const { user } = await createTrainer();

      for (const headers of [client.headers, receptionist]) {
        expect((await detail(user.id, headers)).status).toBe(403);

        expect(
          (await update(
            user.id,
            { specialty: 'Pilates' },
            headers
          )).status
        ).toBe(403);
      }

      const res = await detail(user.id);

      expect(res.status).toBe(200);
      expect(res.body.user.specialty).toBe('Yoga');
    });

  });

  // REGISTRO Y CONSULTA
  describe('Registro y consulta', () => {

    it('Registra un entrenador con datos válidos y conserva sus datos (201/200)', async () => {
      const { data, user } = await createTrainer();

      const expected = {
        email: data.email,
        first_name: data.first_name,
        last_name: data.last_name,
        tipo_documento: data.tipo_documento,
        numero_documento: data.numero_documento,
        phone: data.phone,
        date_of_birth: data.date_of_birth,
        role: 'TRAINER',
        specialty: 'Yoga',
        is_active: true,
      };

      expect(user).toMatchObject(expected);

      const res = await detail(user.id);

      expect(res.status).toBe(200);

      expect(res.body.user).toMatchObject({
        id: user.id,
        ...expected
      });
    });

    it('Registra un entrenador sin teléfono (201)', async () => {
      const { user } = await createTrainer({
        phone: undefined
      });

      expect(user.phone).toBeNull();

      const res = await detail(user.id);

      expect(res.status).toBe(200);
      expect(res.body.user.phone).toBeNull();
    });

    it('Lista dos entrenadores con sus respectivas especialidades (200)', async () => {
      const { user: first } = await createTrainer({
        specialty: 'Yoga'
      });

      const { user: second } = await createTrainer({
        first_name: 'Valeria',
        specialty: 'Crossfit'
      });

      const res = await api.get(usersUrl).set(manager.headers);

      expect(res.status).toBe(200);

      expect(res.body.users).toEqual(expect.arrayContaining([
        expect.objectContaining({
          id: first.id,
          role: 'TRAINER',
          specialty: 'Yoga'
        }),
        expect.objectContaining({
          id: second.id,
          role: 'TRAINER',
          specialty: 'Crossfit'
        }),
      ]));
    });

    it('Devuelve 404 al consultar un ID inexistente', async () => {
      const res = await detail(`USR-${randomUUID().slice(0, 18)}`);

      expect(res.status).toBe(404);
    });

  });

  // VALIDACIONES DE REGISTRO
  describe('Validaciones de registro', () => {

    it.each([
      ['nombre vacío', 'first_name', ''],
      ['apellido vacío', 'last_name', ''],
      ['DNI de 7 dígitos', 'numero_documento', '1234567'],
      ['DNI de ceros', 'numero_documento', '00000000'],
      ['correo inválido', 'email', 'miguel@'],
      ['contraseña corta', 'password', 'Test123'],
      ['especialidad ausente', 'specialty', undefined],
      ['especialidad vacía', 'specialty', ''],
      ['especialidad de un carácter', 'specialty', 'A'],
      ['teléfono inválido', 'phone', '800000004'],
      ['menor de edad', 'date_of_birth', `${new Date().getFullYear() - 10}-03-10`],
      ['fecha inexistente', 'date_of_birth', '1995-02-30'],

    ])('Rechaza %s (400)', async (_name, field, value) => {

      const res = await register(trainerData({
        [field]: value
      }));

      expect(res.status).toBe(400);

      expect(res.body.details).toEqual(expect.arrayContaining([
        expect.objectContaining({ field }),
      ]));

    });

    it('Rechaza un correo duplicado (409)', async () => {
      const { user } = await createTrainer();

      const res = await register(trainerData({
        email: user.email
      }));

      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/correo/i);
    });

    it('Rechaza un DNI duplicado (409)', async () => {
      const { user } = await createTrainer();

      const res = await register(trainerData({
        numero_documento: user.numero_documento
      }));

      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/documento/i);
    });

  });

  // EDICIÓN Y ESTADO
  describe('Edición y estado', () => {

    it('Actualiza datos personales y especialidad y verifica persistencia (200)', async () => {
      const { user } = await createTrainer();

      const changes = {
        first_name: 'Alejandro Jose',
        specialty: 'Pilates',
        phone: '900000003'
      };

      const res = await update(user.id, changes);

      expect(res.status).toBe(200);

      expect(res.body.user).toMatchObject({
        id: user.id,
        role: 'TRAINER',
        ...changes
      });

      const saved = await detail(user.id);

      expect(saved.status).toBe(200);
      expect(saved.body.user).toMatchObject(changes);
    });

    it('Rechaza una especialidad inválida al editar (400)', async () => {
      const { user } = await createTrainer();

      const res = await update(user.id, {
        specialty: ''
      });

      expect(res.status).toBe(400);

      const saved = await detail(user.id);

      expect(saved.status).toBe(200);
      expect(saved.body.user.specialty).toBe('Yoga');
    });

    it('Rechaza la edición con DNI duplicado (409)', async () => {
      const { user: first } = await createTrainer();
      const { user: second } = await createTrainer();

      const res = await update(second.id, {
        numero_documento: first.numero_documento
      });

      expect(res.status).toBe(409);

      const saved = await detail(second.id);

      expect(saved.status).toBe(200);

      expect(saved.body.user.numero_documento)
        .toBe(second.numero_documento);
    });

    it('Desactiva y reactiva la cuenta, verifica persistencia y acceso (200/403)', async () => {
      const { user, data } = await createTrainer();

      const login = () => api.post('/api/auth/login').send({
        email: data.email,
        password: data.password
      });

      expect((await login()).status).toBe(200);

      const off = await update(user.id, {
        is_active: false
      });

      expect(off.status).toBe(200);
      expect(off.body.user.is_active).toBe(false);

      const inactive = await detail(user.id);

      expect(inactive.status).toBe(200);
      expect(inactive.body.user.is_active).toBe(false);

      expect((await login()).status).toBe(403);

      const on = await update(user.id, {
        is_active: true
      });

      expect(on.status).toBe(200);
      expect(on.body.user.is_active).toBe(true);

      const active = await detail(user.id);

      expect(active.status).toBe(200);
      expect(active.body.user.is_active).toBe(true);

      const access = await login();

      expect(access.status).toBe(200);
      expect(access.body.user.id).toBe(user.id);
    });

  });

});
