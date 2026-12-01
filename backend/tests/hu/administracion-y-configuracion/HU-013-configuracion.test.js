import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
} from 'vitest';

import { randomInt, randomUUID } from 'node:crypto';

import {
  api,
  getManagerAuth,
  createTestClientUser,
  deleteTestUser,
  closeDb,
} from '../../helpers.js';

import { pool } from '../../../src/db/index.js';

describe('HU-013 - Configurar parámetros del gimnasio', () => {

  let manager;
  let client;
  let receptionist;
  let trainer;

  let previousSettings = null;
  let snapshotTaken = false;
  let classId;

  const createdIds = new Set();
  const settingsUrl = '/api/settings';

  // Configuración amplia para no interferir
  // con las clases existentes en el entorno local.
  const validSettings = {
    maxCapacity: 80,
    totalRooms: 50,
    openingTime: '00:00',
    closingTime: '23:59',
  };

  const getSettings = (headers = manager.headers) =>
    api.get(settingsUrl).set(headers);

  const saveSettings = (
    changes = {},
    headers = manager.headers
  ) =>
    api.put(settingsUrl)
      .set(headers)
      .send({
        ...validSettings,
        ...changes,
      });

  const onboarding = (
    changes = {},
    headers = manager.headers
  ) =>
    api.post(`${settingsUrl}/onboarding`)
      .set(headers)
      .send({
        ...validSettings,
        acceptTerms: true,
        ...changes,
      });

  // Crear personal temporal.
  const createStaff = async (role) => {

    const data = {
      first_name: 'Luis',
      last_name: 'Pruebas',
      tipo_documento: 'dni',
      numero_documento: String(
        randomInt(10000000, 100000000)
      ),
      email: `hu013-${randomUUID()}@gymtest.com`,
      password: 'TestGym123!',
      phone: '900000009',
      date_of_birth: '1995-05-15',
      role,
      ...(role === 'TRAINER'
        ? { specialty: 'Yoga' }
        : {}),
    };

    const res = await api.post('/api/users')
      .set(manager.headers)
      .send(data);

    if (res.body.user?.id) {
      createdIds.add(res.body.user.id);
    }

    expect(res.status).toBe(201);

    const session = await api.post('/api/auth/login')
      .send({
        email: data.email,
        password: data.password,
      });

    expect(session.status).toBe(200);
    expect(session.body.access_token).toBeTruthy();

    return {
      user: res.body.user,
      headers: {
        Authorization: `Bearer ${session.body.access_token}`,
      },
    };

  };

  // Restaurar exactamente la configuración original.
  const restoreSettings = async () => {

    await pool.query(
      "DELETE FROM gym_settings WHERE id = 'default'"
    );

    if (previousSettings) {

      await pool.query(`
        INSERT INTO gym_settings (
          id,
          max_capacity,
          total_rooms,
          opening_time,
          closing_time,
          is_configured,
          terms_accepted_at,
          configured_by,
          updated_at
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      `, [
        previousSettings.id,
        previousSettings.max_capacity,
        previousSettings.total_rooms,
        previousSettings.opening_time,
        previousSettings.closing_time,
        previousSettings.is_configured,
        previousSettings.terms_accepted_at,
        previousSettings.configured_by,
        previousSettings.updated_at,
      ]);

    }

  };

  // PREPARACIÓN Y LIMPIEZA
  beforeAll(async () => {

    // Protección para evitar modificar una BD remota.
    const localHosts = ['localhost', '127.0.0.1'];

    if (
      !localHosts.includes(
        new URL(process.env.DATABASE_URL).hostname
      ) ||
      !localHosts.includes(
        new URL(process.env.SUPABASE_URL).hostname
      )
    ) {
      throw new Error(
        'HU-013 debe ejecutarse en una base de datos local'
      );
    }

    // Guardar configuración original.
    const previous = await pool.query(
      "SELECT * FROM gym_settings WHERE id = 'default'"
    );

    previousSettings = previous.rows[0] || null;
    snapshotTaken = true;

    manager = await getManagerAuth();

    client = await createTestClientUser();

    if (client.user?.id) {
      createdIds.add(client.user.id);
    }

    expect(client.token).toBeTruthy();

    receptionist = await createStaff('RECEPTIONIST');
    trainer = await createStaff('TRAINER');

    const initial = await saveSettings();

    expect(initial.status).toBe(200);

    // Clase temporal para comprobar conflictos
    // de salas y horarios.
    classId = `CLS-${randomUUID().slice(0, 20)}`;

    await pool.query(`
      INSERT INTO classes (
        id,
        nombre_clase,
        categoria,
        entrenador_id,
        sala,
        dia_semana,
        hora_inicio,
        hora_fin,
        cupo_maximo,
        estado
      )
      VALUES (
        $1, 'Clase HU013', 'basica',
        $2, 'Sala 50', 1,
        '08:00:00', '09:00:00',
        15, 'activa'
      )
    `, [
      classId,
      trainer.user.id,
    ]);

  }, 30000);

  afterAll(async () => {

    try {

      if (classId) {
        await pool.query(
          'DELETE FROM classes WHERE id = $1',
          [classId]
        );
      }

    } finally {

      try {

        if (snapshotTaken) {
          await restoreSettings();
        }

      } finally {

        try {

          for (const id of createdIds) {
            await deleteTestUser(id);
          }

        } finally {
          await closeDb();
        }

      }

    }

  }, 30000);

  // AUTENTICACIÓN Y PERMISOS
  describe('Autenticación y permisos', () => {

    it('Rechaza consultar configuración sin autenticación (401)', async () => {

      const res = await api.get(settingsUrl);

      expect(res.status).toBe(401);

    });

    it('Rechaza modificar configuración sin autenticación (401)', async () => {

      const res = await saveSettings({}, {});

      expect(res.status).toBe(401);

    });

    it('Rechaza onboarding sin autenticación (401)', async () => {

      const res = await onboarding({}, {});

      expect(res.status).toBe(401);

    });

    const headersFor = (role) => ({
      MANAGER: manager.headers,
      CLIENT: client.headers,
      RECEPTIONIST: receptionist.headers,
      TRAINER: trainer.headers,
    })[role];

    it.each([
      'MANAGER',
      'CLIENT',
      'RECEPTIONIST',
      'TRAINER',
    ])('Permite consultar configuración al rol %s (200)', async (role) => {

      const res = await getSettings(headersFor(role));

      expect(res.status).toBe(200);

      expect(res.body.settings).toEqual(
        expect.objectContaining(validSettings)
      );

    });

    it.each([
      'CLIENT',
      'RECEPTIONIST',
      'TRAINER',
    ])('Impide modificar configuración al rol %s (403)', async (role) => {

      const before = await getSettings();

      expect(before.status).toBe(200);

      const res = await saveSettings(
        { maxCapacity: 100 },
        headersFor(role)
      );

      expect(res.status).toBe(403);

      const after = await getSettings();

      expect(after.status).toBe(200);
      expect(after.body.settings)
        .toEqual(before.body.settings);

    });

    it.each([
      'CLIENT',
      'RECEPTIONIST',
      'TRAINER',
    ])('Impide completar onboarding al rol %s (403)', async (role) => {

      const res = await onboarding(
        {},
        headersFor(role)
      );

      expect(res.status).toBe(403);

    });

  });

  // ACTUALIZACIÓN Y PERSISTENCIA
  describe('Actualización y persistencia', () => {

    it('Permite al gerente actualizar los parámetros y conserva los cambios (200)', async () => {

      const changes = {
        maxCapacity: 120,
        totalRooms: 50,
        openingTime: '05:00',
        closingTime: '22:00',
      };

      const res = await saveSettings(changes);

      expect(res.status).toBe(200);

      expect(res.body.settings)
        .toMatchObject(changes);

      const saved = await getSettings();

      expect(saved.status).toBe(200);
      expect(saved.body.settings)
        .toMatchObject(changes);

    });

    it.each([
      1,
      5000,
    ])('Acepta el límite válido de aforo %i (200)', async (maxCapacity) => {

      const res = await saveSettings({
        maxCapacity,
      });

      expect(res.status).toBe(200);
      expect(res.body.settings.maxCapacity)
        .toBe(maxCapacity);

      const saved = await getSettings();

      expect(saved.status).toBe(200);
      expect(saved.body.settings.maxCapacity)
        .toBe(maxCapacity);

    });

    it('Acepta el máximo de 50 salas (200)', async () => {

      const res = await saveSettings({
        totalRooms: 50,
      });

      expect(res.status).toBe(200);
      expect(res.body.settings.totalRooms).toBe(50);

      const saved = await getSettings();

      expect(saved.status).toBe(200);
      expect(saved.body.settings.totalRooms).toBe(50);

    });

  });

  // VALIDACIONES DE PARÁMETROS
  describe('Validaciones de parámetros', () => {

    it.each([

      ['aforo cero', { maxCapacity: 0 }],
      ['aforo negativo', { maxCapacity: -10 }],
      ['aforo decimal', { maxCapacity: 10.5 }],
      ['aforo mayor a 5000', { maxCapacity: 5001 }],
      ['aforo no numérico', { maxCapacity: 'abc' }],
      ['aforo ausente', { maxCapacity: undefined }],

      ['cero salas', { totalRooms: 0 }],
      ['salas negativas', { totalRooms: -1 }],
      ['salas decimales', { totalRooms: 2.5 }],
      ['más de 50 salas', { totalRooms: 51 }],
      ['salas ausentes', { totalRooms: undefined }],

      ['apertura inválida', { openingTime: '25:00' }],
      ['cierre inválido', { closingTime: '22:60' }],
      ['apertura vacía', { openingTime: '' }],
      ['cierre ausente', { closingTime: undefined }],

      ['horarios iguales', {
        openingTime: '08:00',
        closingTime: '08:00',
      }],

      ['horarios invertidos', {
        openingTime: '18:00',
        closingTime: '08:00',
      }],

    ])('Rechaza %s sin modificar la configuración (400)', async (_name, changes) => {

      const before = await getSettings();

      expect(before.status).toBe(200);

      const res = await saveSettings(changes);

      expect(res.status).toBe(400);
      expect(res.body.error).toBeTruthy();

      const after = await getSettings();

      expect(after.status).toBe(200);
      expect(after.body.settings)
        .toEqual(before.body.settings);

    });

  });

  // CONFLICTOS CON CLASES ACTIVAS
  describe('Conflictos con clases activas', () => {

    it.each([

      ['reducir salas ocupadas', {
        totalRooms: 49,
      }],

      ['abrir después del inicio de una clase', {
        openingTime: '08:30',
      }],

      ['cerrar antes del fin de una clase', {
        closingTime: '08:30',
      }],

    ])('Impide %s (409)', async (_name, changes) => {

      const before = await getSettings();

      expect(before.status).toBe(200);

      const res = await saveSettings(changes);

      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/clase/i);

      const after = await getSettings();

      expect(after.status).toBe(200);
      expect(after.body.settings)
        .toEqual(before.body.settings);

    });

  });

  // CONFIGURACIÓN INICIAL
  describe('Configuración inicial del gimnasio', () => {

    it('Retorna valores predeterminados antes del onboarding', async () => {

      await pool.query(
        "DELETE FROM gym_settings WHERE id = 'default'"
      );

      const res = await getSettings();

      expect(res.status).toBe(200);

      expect(res.body.settings).toMatchObject({
        maxCapacity: 50,
        totalRooms: 5,
        openingTime: '06:00',
        closingTime: '22:00',
        isConfigured: false,
        termsAcceptedAt: null,
      });

    });

    it('Rechaza onboarding sin aceptar términos (400)', async () => {

      const res = await onboarding({
        acceptTerms: false,
      });

      expect(res.status).toBe(400);
      expect(res.body.error).toBeTruthy();

    });

    it('Permite completar onboarding y rechaza repetirlo (200/409)', async () => {

      // Establecer la precondición de esta prueba.
      await pool.query(
        "DELETE FROM gym_settings WHERE id = 'default'"
      );

      const res = await onboarding();

      expect(res.status).toBe(200);

      expect(res.body.settings).toMatchObject({
        ...validSettings,
        isConfigured: true,
        configuredBy: manager.user.id,
      });

      expect(res.body.settings.termsAcceptedAt)
        .toBeTruthy();

      const saved = await getSettings();

      expect(saved.status).toBe(200);
      expect(saved.body.settings.isConfigured)
        .toBe(true);

      const repeat = await onboarding({
        maxCapacity: 150,
      });

      expect(repeat.status).toBe(409);

      const after = await getSettings();

      expect(after.status).toBe(200);
      expect(after.body.settings)
        .toEqual(saved.body.settings);

    });

    it('Rechaza horarios de atención menores a 4 horas (400)', async () => {
      const shortRes = await api
        .put('/api/settings')
        .set(manager.headers)
        .send({
          ...validSettings,
          openingTime: '10:00',
          closingTime: '10:01',
        });
      expect(shortRes.status).toBe(400);
      expect(shortRes.body.error).toMatch(/4 horas/i);

      const underFourRes = await api
        .put('/api/settings')
        .set(manager.headers)
        .send({
          ...validSettings,
          openingTime: '10:00',
          closingTime: '13:59',
        });
      expect(underFourRes.status).toBe(400);
      expect(underFourRes.body.error).toMatch(/4 horas/i);
    });

  });

});
