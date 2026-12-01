
import {
  describe, it, expect, beforeAll, afterAll
} from 'vitest';

import { randomInt, randomUUID } from 'node:crypto';

import {
  api,
  getManagerAuth as autenticarGerente,
  createTestClientUser as crearClientePrueba,
  deleteTestUser as eliminarUsuarioPrueba,
  closeDb as cerrarBaseDatos,
} from '../../helpers.js';

import { pool } from '../../../src/db/index.js';

describe('HU-013 - Configurar parámetros del gimnasio', () => {

  let gerente;
  let cliente;
  let recepcionista;
  let entrenador;

  let configuracionOriginal = null;
  let respaldoRealizado = false;
  let identificadorClase;

  const usuariosCreados = new Set();
  const rutaConfiguracion = '/api/settings';

  // DATOS BASE DE PRUEBA

  const configuracionBase = {
    maxCapacity: 80,
    totalRooms: 50,
    openingTime: '00:00',
    closingTime: '23:59',
  };

  // FUNCIONES AUXILIARES

  const consultarConfiguracion = (
    cabeceras = gerente.headers
  ) => api.get(rutaConfiguracion)
    .set(cabeceras);

  const guardarConfiguracion = (
    cambios = {},
    cabeceras = gerente.headers
  ) => api.put(rutaConfiguracion)
    .set(cabeceras)
    .send({
      ...configuracionBase,
      ...cambios,
    });

  const configurarPorPrimeraVez = (
    cambios = {},
    cabeceras = gerente.headers
  ) => api.post(`${rutaConfiguracion}/onboarding`)
    .set(cabeceras)
    .send({
      ...configuracionBase,
      acceptTerms: true,
      ...cambios,
    });

  const presentar = configuracion => ({
    Aforo: configuracion.maxCapacity,
    Salas: configuracion.totalRooms,
    Apertura: configuracion.openingTime,
    Cierre: configuracion.closingTime,
  });

  const mostrar = (codigo, entrada, esperado, obtenido) => {
    console.log(`${codigo} | Datos de entrada:`, entrada);
    console.log(`${codigo} | Resultado esperado:`, esperado);
    console.log(`${codigo} | Resultado obtenido:`, obtenido);
  };

  const caso = (numero, titulo, ejecutar) => {
    it(
      `HU-013-CP-${String(numero).padStart(2, '0')}: ${titulo}`,
      ejecutar
    );
  };

  const crearPersonal = async rol => {

    const datos = {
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
      role: rol,
      ...(rol === 'TRAINER'
        ? { specialty: 'Yoga' }
        : {}),
    };

    const respuesta = await api.post('/api/users')
      .set(gerente.headers)
      .send(datos);

    if (respuesta.body.user?.id) {
      usuariosCreados.add(respuesta.body.user.id);
    }

    expect(respuesta.status).toBe(201);

    const sesion = await api.post('/api/auth/login')
      .send({
        email: datos.email,
        password: datos.password,
      });

    expect(sesion.status).toBe(200);
    expect(sesion.body.access_token).toBeTruthy();

    return {
      usuario: respuesta.body.user,
      headers: {
        Authorization: `Bearer ${sesion.body.access_token}`,
      },
    };
  };

  const cabecerasRol = rol => ({
    Gerente: gerente.headers,
    Cliente: cliente.headers,
    Recepcionista: recepcionista.headers,
    Entrenador: entrenador.headers,
  })[rol];

  // RESTAURAR CONFIGURACIÓN ORIGINAL

  const restaurarConfiguracion = async () => {

    if (!configuracionOriginal) {

      await pool.query(
        "DELETE FROM gym_settings WHERE id = 'default'"
      );

      return;
    }

    const original = configuracionOriginal;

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
      ON CONFLICT (id) DO UPDATE SET
        max_capacity = EXCLUDED.max_capacity,
        total_rooms = EXCLUDED.total_rooms,
        opening_time = EXCLUDED.opening_time,
        closing_time = EXCLUDED.closing_time,
        is_configured = EXCLUDED.is_configured,
        terms_accepted_at = EXCLUDED.terms_accepted_at,
        configured_by = EXCLUDED.configured_by,
        updated_at = EXCLUDED.updated_at
    `, [
      original.id,
      original.max_capacity,
      original.total_rooms,
      original.opening_time,
      original.closing_time,
      original.is_configured,
      original.terms_accepted_at,
      original.configured_by,
      original.updated_at,
    ]);
  };

  // PREPARACIÓN

  beforeAll(async () => {

    // Estas pruebas deben ejecutarse exclusivamente
    // en una base de datos local.

    const servidoresLocales = [
      'localhost',
      '127.0.0.1',
    ];

    if (
      !servidoresLocales.includes(
        new URL(process.env.DATABASE_URL).hostname
      ) ||
      !servidoresLocales.includes(
        new URL(process.env.SUPABASE_URL).hostname
      )
    ) {
      throw new Error(
        'HU-013 debe ejecutarse en una base de datos local'
      );
    }

    // Guardar una copia de los parámetros originales.

    const respaldo = await pool.query(
      "SELECT * FROM gym_settings WHERE id = 'default'"
    );

    configuracionOriginal = respaldo.rows[0] || null;
    respaldoRealizado = true;

    gerente = await autenticarGerente();
    cliente = await crearClientePrueba();

    if (cliente.user?.id) {
      usuariosCreados.add(cliente.user.id);
    }

    expect(cliente.token).toBeTruthy();

    recepcionista = await crearPersonal('RECEPTIONIST');
    entrenador = await crearPersonal('TRAINER');

    const inicial = await guardarConfiguracion();

    expect(inicial.status).toBe(200);

    // Clase temporal:
    // Sala 50, lunes, de 08:00 a 09:00.
    // Cupo máximo de 15 personas.

    identificadorClase =
      `CLS-${randomUUID().slice(0, 20)}`;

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
        $1,
        'Clase HU013',
        'basica',
        $2,
        'Sala 50',
        1,
        '08:00:00',
        '09:00:00',
        15,
        'activa'
      )
    `, [
      identificadorClase,
      entrenador.usuario.id,
    ]);

  }, 30000);

  // LIMPIEZA

  afterAll(async () => {

    try {

      if (identificadorClase) {
        await pool.query(
          'DELETE FROM classes WHERE id = $1',
          [identificadorClase]
        );
      }

    } finally {

      try {
        if (respaldoRealizado) {
          await restaurarConfiguracion();
        }
      } finally {

        try {
          for (const identificador of usuariosCreados) {
            await eliminarUsuarioPrueba(identificador);
          }
        } finally {
          await cerrarBaseDatos();
        }

      }

    }

  }, 30000);

  // AUTENTICACIÓN Y PERMISOS

  describe('Autenticación y permisos', () => {

    caso(1, 'Rechaza consultar configuración sin autenticación', async () => {
      const respuesta = await api.get(rutaConfiguracion);
      expect(respuesta.status).toBe(401);
    });

    caso(2, 'Rechaza modificar configuración sin autenticación', async () => {
      const respuesta = await guardarConfiguracion({}, {});
      expect(respuesta.status).toBe(401);
    });

    caso(3, 'Rechaza configuración inicial sin autenticación', async () => {
      const respuesta = await configurarPorPrimeraVez({}, {});
      expect(respuesta.status).toBe(401);
    });

    for (const [numero, rol] of [
      [4, 'Gerente'],
      [5, 'Cliente'],
      [6, 'Recepcionista'],
      [7, 'Entrenador'],
    ]) {

      caso(
        numero,
        `Permite consultar configuración al ${rol.toLowerCase()}`,
        async () => {

          const respuesta = await consultarConfiguracion(
            cabecerasRol(rol)
          );

          expect(respuesta.status).toBe(200);

          expect(respuesta.body.settings)
            .toMatchObject(configuracionBase);

        }
      );

    }

    for (const [numero, rol] of [
      [8, 'Cliente'],
      [9, 'Recepcionista'],
      [10, 'Entrenador'],
    ]) {

      caso(
        numero,
        `Impide modificar configuración al ${rol.toLowerCase()}`,
        async () => {

          const antes = await consultarConfiguracion();

          expect(antes.status).toBe(200);

          const respuesta = await guardarConfiguracion(
            { maxCapacity: 100 },
            cabecerasRol(rol)
          );

          expect(respuesta.status).toBe(403);

          const despues = await consultarConfiguracion();

          expect(despues.status).toBe(200);

          expect(despues.body.settings)
            .toEqual(antes.body.settings);

        }
      );

    }

    for (const [numero, rol] of [
      [11, 'Cliente'],
      [12, 'Recepcionista'],
      [13, 'Entrenador'],
    ]) {

      caso(
        numero,
        `Impide completar configuración inicial al ${rol.toLowerCase()}`,
        async () => {

          const respuesta = await configurarPorPrimeraVez(
            {},
            cabecerasRol(rol)
          );

          expect(respuesta.status).toBe(403);

        }
      );

    }

  });

  // ACTUALIZACIÓN Y PERSISTENCIA

  describe('Actualización y persistencia', () => {

    caso(14, 'Permite al gerente actualizar los parámetros y conserva los cambios', async () => {

      const entrada = {
        maxCapacity: 120,
        totalRooms: 50,
        openingTime: '05:00',
        closingTime: '22:00',
      };

      const respuesta = await guardarConfiguracion(entrada);

      expect(respuesta.status).toBe(200);

      expect(respuesta.body.settings)
        .toMatchObject(entrada);

      const consulta = await consultarConfiguracion();

      expect(consulta.status).toBe(200);

      const esperado = {
        Aforo: 120,
        Salas: 50,
        Apertura: '05:00',
        Cierre: '22:00',
      };

      const obtenido = presentar(consulta.body.settings);

      mostrar(
        'HU-013-CP-14',
        presentar(entrada),
        esperado,
        obtenido
      );

      expect(obtenido).toEqual(esperado);

      expect(consulta.body.settings)
        .toMatchObject(entrada);

    });

    for (const [numero, aforo] of [
      [15, 1],
      [16, 5000],
    ]) {

      caso(
        numero,
        `Acepta el límite válido de aforo ${aforo}`,
        async () => {

          const respuesta = await guardarConfiguracion({
            maxCapacity: aforo,
          });

          expect(respuesta.status).toBe(200);

          expect(respuesta.body.settings.maxCapacity)
            .toBe(aforo);

          const consulta = await consultarConfiguracion();

          expect(consulta.status).toBe(200);

          mostrar(
            `HU-013-CP-${numero}`,
            { Aforo: aforo },
            { Aforo: aforo },
            { Aforo: consulta.body.settings.maxCapacity }
          );

          expect(consulta.body.settings.maxCapacity)
            .toBe(aforo);

        }
      );

    }

    caso(17, 'Acepta el máximo de 50 salas', async () => {

      const respuesta = await guardarConfiguracion({
        totalRooms: 50,
      });

      expect(respuesta.status).toBe(200);
      expect(respuesta.body.settings.totalRooms).toBe(50);

      const consulta = await consultarConfiguracion();

      expect(consulta.status).toBe(200);
      expect(consulta.body.settings.totalRooms).toBe(50);

    });

  });

  // VALIDACIONES DE PARÁMETROS

  describe('Validaciones de parámetros', () => {

    const casosInvalidos = [

      [18, 'aforo cero', { maxCapacity: 0 }],

      [19, 'aforo negativo', { maxCapacity: -10 }],

      [20, 'aforo decimal', { maxCapacity: 10.5 }],

      [21, 'aforo mayor a 5000', { maxCapacity: 5001 }],

      [22, 'aforo no numérico', { maxCapacity: 'abc' }],

      [23, 'aforo ausente', { maxCapacity: undefined }],

      [24, 'cero salas', { totalRooms: 0 }],

      [25, 'salas negativas', { totalRooms: -1 }],

      [26, 'salas decimales', { totalRooms: 2.5 }],

      [27, 'más de 50 salas', { totalRooms: 51 }],

      [28, 'salas ausentes', { totalRooms: undefined }],

      [29, 'apertura inválida', { openingTime: '25:00' }],

      [30, 'cierre inválido', { closingTime: '22:60' }],

      [31, 'apertura vacía', { openingTime: '' }],

      [32, 'cierre ausente', { closingTime: undefined }],

      [33, 'horarios iguales', {
        openingTime: '08:00',
        closingTime: '08:00',
      }],

      [34, 'horarios invertidos', {
        openingTime: '18:00',
        closingTime: '08:00',
      }],

    ];

    for (const [
      numero, nombre, cambios
    ] of casosInvalidos) {

      caso(
        numero,
        `Rechaza ${nombre} sin modificar la configuración`,
        async () => {

          const antes = await consultarConfiguracion();

          expect(antes.status).toBe(200);

          const respuesta = await guardarConfiguracion(cambios);

          const despues = await consultarConfiguracion();

          expect(despues.status).toBe(200);

          const esperado = {
            Guardado: false,
            Configuracion: presentar(antes.body.settings),
          };

          const obtenido = {
            Guardado: respuesta.status === 200,
            Configuracion: presentar(despues.body.settings),
          };

          mostrar(
            `HU-013-CP-${numero}`,
            presentar({
              ...configuracionBase,
              ...cambios,
            }),
            esperado,
            obtenido
          );

          expect(respuesta.status).toBe(400);
          expect(respuesta.body.error).toBeTruthy();

          expect(obtenido).toEqual(esperado);

          expect(despues.body.settings)
            .toEqual(antes.body.settings);

        }
      );

    }

  });

  // CONFLICTOS CON CLASES ACTIVAS

  describe('Conflictos con clases activas', () => {

    const conflictos = [

      [
        35,
        'reducir salas ocupadas',
        { totalRooms: 49 },
      ],

      [
        36,
        'abrir después del inicio de una clase',
        { openingTime: '08:30' },
      ],

      [
        37,
        'cerrar antes del fin de una clase',
        { closingTime: '08:30' },
      ],

    ];

    for (const [
      numero, nombre, cambios
    ] of conflictos) {

      caso(numero, `Impide ${nombre}`, async () => {

        const antes = await consultarConfiguracion();

        expect(antes.status).toBe(200);

        const respuesta = await guardarConfiguracion(cambios);

        const despues = await consultarConfiguracion();

        expect(despues.status).toBe(200);

        mostrar(
          `HU-013-CP-${numero}`,
          {
            Clase: 'Clase HU013',
            Sala: 'Sala 50',
            Inicio: '08:00',
            Fin: '09:00',
            NuevosParametros: presentar({
              ...configuracionBase,
              ...cambios,
            }),
          },
          {
            Guardado: false,
            ConflictoConClase: true,
          },
          {
            Guardado: respuesta.status === 200,
            ConflictoConClase:
              respuesta.status === 409 &&
              /clase/i.test(respuesta.body.error || ''),
          }
        );

        expect(respuesta.status).toBe(409);
        expect(respuesta.body.error).toMatch(/clase/i);

        expect(despues.body.settings)
          .toEqual(antes.body.settings);

      });

    }

  });

  // CONFIGURACIÓN INICIAL

  describe('Configuración inicial del gimnasio', () => {

    caso(38, 'Retorna valores predeterminados antes de la configuración inicial', async () => {

      await pool.query(
        "DELETE FROM gym_settings WHERE id = 'default'"
      );

      const respuesta = await consultarConfiguracion();

      expect(respuesta.status).toBe(200);

      const esperado = {
        maxCapacity: 50,
        totalRooms: 5,
        openingTime: '06:00',
        closingTime: '22:00',
        isConfigured: false,
        termsAcceptedAt: null,
      };

      mostrar(
        'HU-013-CP-38',
        'Gimnasio sin configuración inicial',
        {
          ...presentar(esperado),
          Configurado: false,
          TerminosAceptados: false,
        },
        {
          ...presentar(respuesta.body.settings),
          Configurado: respuesta.body.settings.isConfigured,
          TerminosAceptados:
            Boolean(respuesta.body.settings.termsAcceptedAt),
        }
      );

      expect(respuesta.body.settings).toMatchObject(esperado);

    });

    caso(39, 'Rechaza configuración inicial sin aceptar términos', async () => {

      const respuesta = await configurarPorPrimeraVez({
        acceptTerms: false,
      });

      expect(respuesta.status).toBe(400);
      expect(respuesta.body.error).toBeTruthy();

    });

    caso(40, 'Permite completar configuración inicial y rechaza repetirla', async () => {

      await pool.query(
        "DELETE FROM gym_settings WHERE id = 'default'"
      );

      const respuesta = await configurarPorPrimeraVez();

      expect(respuesta.status).toBe(200);

      expect(respuesta.body.settings).toMatchObject({
        ...configuracionBase,
        isConfigured: true,
        configuredBy: gerente.user.id,
      });

      expect(respuesta.body.settings.termsAcceptedAt)
        .toBeTruthy();

      const guardado = await consultarConfiguracion();

      expect(guardado.status).toBe(200);
      expect(guardado.body.settings.isConfigured).toBe(true);

      const repeticion = await configurarPorPrimeraVez({
        maxCapacity: 150,
      });

      expect(repeticion.status).toBe(409);

      const despues = await consultarConfiguracion();

      expect(despues.status).toBe(200);

      expect(despues.body.settings)
        .toEqual(guardado.body.settings);

      mostrar(
        'HU-013-CP-40',
        {
          ...presentar(configuracionBase),
          AceptarTerminos: true,
          AforoSegundoIntento: 150,
        },
        {
          Configurado: true,
          SegundoIntentoPermitido: false,
          AforoFinal: 80,
        },
        {
          Configurado: despues.body.settings.isConfigured,
          SegundoIntentoPermitido: repeticion.status === 200,
          AforoFinal: despues.body.settings.maxCapacity,
        }
      );

    });

    it('HU-013-CP-41: Rechaza horarios de atención menores a 4 horas', async () => {
      const shortRes = await api
  .put('/api/settings')
  .set(gerente.headers)
  .send({
    ...configuracionBase,
          openingTime: '10:00',
          closingTime: '10:01',
        });
      expect(shortRes.status).toBe(400);
      expect(shortRes.body.error).toMatch(/4 horas/i);

      const underFourRes = await api
        .put('/api/settings')
        .set(gerente.headers)
        .send({
          ...configuracionBase,
          openingTime: '10:00',
          closingTime: '13:59',
        });
      expect(underFourRes.status).toBe(400);
      expect(underFourRes.body.error).toMatch(/4 horas/i);
    });

  });

});
