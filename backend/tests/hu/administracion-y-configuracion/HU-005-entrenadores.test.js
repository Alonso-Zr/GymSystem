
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
  getManagerAuth as autenticarGerente,
  createTestClientUser as crearClientePrueba,
  deleteTestUser as eliminarUsuarioPrueba,
  closeDb as cerrarBaseDatos,
} from '../../helpers.js';

describe('HU-005 - Gestión de entrenadores', () => {

  let gerente;
  let cliente;
  let recepcionista;

  const usuariosCreados = new Set();
  const rutaUsuarios = '/api/users';

  // DATOS BASE DEL ENTRENADOR
  const datosEntrenador = (cambios = {}) => ({
    first_name: 'Alejandro',
    last_name: 'Torres Garcia',
    tipo_documento: 'dni',
    numero_documento: String(
      randomInt(10000000, 100000000)
    ),
    email: `hu005-${randomUUID()}@gymtest.com`,
    password: 'TestGym123!',
    specialty: 'Yoga',
    phone: '900000001',
    date_of_birth: '1995-05-15',
    role: 'TRAINER',
    ...cambios,
  });

  // FUNCIONES AUXILIARES
  const registrar = async (
    datos,
    cabeceras = gerente.headers
  ) => {

    const respuesta = await api.post(rutaUsuarios)
      .set(cabeceras)
      .send(datos);

    if (respuesta.body.user?.id) {
      usuariosCreados.add(respuesta.body.user.id);
    }

    return respuesta;

  };

  const crearEntrenador = async (cambios = {}) => {

    const datos = datosEntrenador(cambios);
    const respuesta = await registrar(datos);

    expect(respuesta.status).toBe(201);
    expect(respuesta.body.user.id).toBeDefined();

    return {
      datos,
      usuario: respuesta.body.user,
    };

  };

  const consultar = (
    identificador,
    cabeceras = gerente.headers
  ) =>
    api.get(`${rutaUsuarios}/${identificador}`)
      .set(cabeceras);

  const actualizar = (
    identificador,
    cambios,
    cabeceras = gerente.headers
  ) =>
    api.patch(`${rutaUsuarios}/${identificador}`)
      .set(cabeceras)
      .send(cambios);

  // Presentar los datos en español para la demostración.
  const presentarEntrenador = (usuario) => ({
    Nombres: usuario.first_name,
    Apellidos: usuario.last_name,
    Documento: usuario.numero_documento,
    Correo: usuario.email,
    Celular: usuario.phone,
    Nacimiento: usuario.date_of_birth,
    Especialidad: usuario.specialty,
    Rol: usuario.role === 'TRAINER'
      ? 'Entrenador'
      : usuario.role,
    Estado: usuario.is_active
      ? 'Activo'
      : 'Inactivo',
  });

  // PREPARACIÓN DE LAS PRUEBAS
  beforeAll(async () => {

    gerente = await autenticarGerente();

    cliente = await crearClientePrueba();

    if (cliente.user?.id) {
      usuariosCreados.add(cliente.user.id);
    }

    expect(cliente.token).toBeTruthy();

    const datosRecepcionista = datosEntrenador({
      role: 'RECEPTIONIST',
      specialty: undefined,
    });

    const respuesta = await registrar(
      datosRecepcionista
    );

    expect(respuesta.status).toBe(201);

    const sesion = await api.post('/api/auth/login')
      .send({
        email: datosRecepcionista.email,
        password: datosRecepcionista.password,
      });

    expect(sesion.status).toBe(200);
    expect(sesion.body.access_token).toBeTruthy();

    recepcionista = {
      Authorization:
        `Bearer ${sesion.body.access_token}`,
    };

  });

  // LIMPIEZA DE LOS DATOS DE PRUEBA
  afterAll(async () => {

    for (const identificador of usuariosCreados) {
      await eliminarUsuarioPrueba(identificador);
    }

    await cerrarBaseDatos();

  });
  // AUTENTICACIÓN Y PERMISOS
  describe('Autenticación y permisos', () => {

    it('HU-005-CP-01: Rechaza el listado sin autenticación', async () => {

      const respuesta = await api.get(rutaUsuarios);

      expect(respuesta.status).toBe(401);

    });

    it('HU-005-CP-02: Rechaza el registro sin autenticación', async () => {

      const respuesta = await registrar(
        datosEntrenador(),
        {}
      );

      expect(respuesta.status).toBe(401);

    });

    it('HU-005-CP-03: Impide al cliente consultar el listado', async () => {

      const respuesta = await api.get(rutaUsuarios)
        .set(cliente.headers);

      expect(respuesta.status).toBe(403);

    });

    it('HU-005-CP-04: Impide al cliente registrar entrenadores', async () => {

      const respuesta = await registrar(
        datosEntrenador(),
        cliente.headers
      );

      expect(respuesta.status).toBe(403);

    });

    it('HU-005-CP-05: Impide al recepcionista registrar entrenadores', async () => {

      const respuesta = await registrar(
        datosEntrenador(),
        recepcionista
      );

      expect(respuesta.status).toBe(403);

    });

    it('HU-005-CP-06: El listado del recepcionista no incluye entrenadores', async () => {

      const { usuario } = await crearEntrenador();

      const respuesta = await api.get(rutaUsuarios)
        .set(recepcionista);

      expect(respuesta.status).toBe(200);

      expect(respuesta.body.users).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: cliente.user.id,
            role: 'CLIENT',
          }),
        ])
      );

      expect(
        respuesta.body.users.some(
          persona => persona.id === usuario.id
        )
      ).toBe(false);

      expect(
        respuesta.body.users.every(
          persona => persona.role === 'CLIENT'
        )
      ).toBe(true);

    });

    it('HU-005-CP-07: Impide consultar o editar otro entrenador sin permisos', async () => {

      const { usuario } = await crearEntrenador();

      for (const cabeceras of [
        cliente.headers,
        recepcionista,
      ]) {

        const consulta = await consultar(
          usuario.id,
          cabeceras
        );

        expect(consulta.status).toBe(403);

        const modificacion = await actualizar(
          usuario.id,
          { specialty: 'Pilates' },
          cabeceras
        );

        expect(modificacion.status).toBe(403);

      }

      const respuesta = await consultar(usuario.id);

      expect(respuesta.status).toBe(200);

      expect(respuesta.body.user.specialty)
        .toBe('Yoga');

    });

  });

  // REGISTRO Y CONSULTA
  describe('Registro y consulta', () => {

    it('HU-005-CP-08: Registra un entrenador con datos válidos y conserva sus datos', async () => {

      // Datos de entrada de la prueba.

      const entrada = {
        first_name: 'Alejandro',
        last_name: 'Torres Garcia',
        tipo_documento: 'dni',
        phone: '900000001',
        date_of_birth: '1995-05-15',
        specialty: 'Yoga',
        password: 'TestGym123!',
        role: 'TRAINER',
      };

      // Registrar al entrenador.

      const { datos, usuario } =
        await crearEntrenador(entrada);

      // Resultado esperado.

      const resultadoEsperado = {
        first_name: 'Alejandro',
        last_name: 'Torres Garcia',
        tipo_documento: 'dni',
        numero_documento: datos.numero_documento,
        email: datos.email,
        phone: '900000001',
        date_of_birth: '1995-05-15',
        specialty: 'Yoga',
        role: 'TRAINER',
        is_active: true,
      };

      expect(usuario).toMatchObject(
        resultadoEsperado
      );

      // Consultar los datos almacenados.

      const respuesta = await consultar(usuario.id);

      expect(respuesta.status).toBe(200);

      const resultadoObtenido =
        respuesta.body.user;

      // Mostrar los datos de entrada y los resultados.
      // No se muestran contraseñas ni sesiones.

      console.log(
        'HU-005-CP-08 | Datos de entrada:',
        presentarEntrenador({
          ...datos,
          is_active: true,
        })
      );

      console.log(
        'HU-005-CP-08 | Resultado esperado:',
        presentarEntrenador(resultadoEsperado)
      );

      console.log(
        'HU-005-CP-08 | Resultado obtenido:',
        presentarEntrenador(resultadoObtenido)
      );

      // Comparar todos los datos.

      expect(resultadoObtenido).toMatchObject({
        id: usuario.id,
        ...resultadoEsperado,
      });

    });

    it('HU-005-CP-09: Registra un entrenador sin teléfono', async () => {

      const { usuario } = await crearEntrenador({
        phone: undefined,
      });

      expect(usuario.phone).toBeNull();

      const respuesta = await consultar(usuario.id);

      expect(respuesta.status).toBe(200);
      expect(respuesta.body.user.phone).toBeNull();

    });

    it('HU-005-CP-10: Lista dos entrenadores con sus respectivas especialidades', async () => {

      // Primer entrenador

      const { usuario: entrenadorUno } =
        await crearEntrenador({
          first_name: 'Alejandro',
          specialty: 'Yoga',
        });

      // Segundo entrenador

      const { usuario: entrenadorDos } =
        await crearEntrenador({
          first_name: 'Valeria',
          specialty: 'Crossfit',
        });

      const respuesta = await api.get(rutaUsuarios)
        .set(gerente.headers);

      expect(respuesta.status).toBe(200);

      const resultadoEsperado = [
        {
          Nombres: 'Alejandro',
          Especialidad: 'Yoga',
        },
        {
          Nombres: 'Valeria',
          Especialidad: 'Crossfit',
        },
      ];

      const resultadoObtenido = [
        entrenadorUno.id,
        entrenadorDos.id,
      ].map(identificador => {

        const entrenador = respuesta.body.users.find(
          persona => persona.id === identificador
        );

        return {
          Nombres: entrenador?.first_name,
          Especialidad: entrenador?.specialty,
        };

      });

      console.log(
        'HU-005-CP-10 | Resultado esperado:',
        resultadoEsperado
      );

      console.log(
        'HU-005-CP-10 | Resultado obtenido:',
        resultadoObtenido
      );

      expect(resultadoObtenido).toEqual(
        resultadoEsperado
      );

      expect(respuesta.body.users).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: entrenadorUno.id,
            first_name: 'Alejandro',
            role: 'TRAINER',
            specialty: 'Yoga',
          }),
          expect.objectContaining({
            id: entrenadorDos.id,
            first_name: 'Valeria',
            role: 'TRAINER',
            specialty: 'Crossfit',
          }),
        ])
      );

    });

    it('HU-005-CP-11: Consulta de un ID inexistente', async () => {

      const identificadorInexistente =
        `USR-${randomUUID().slice(0, 18)}`;

      const respuesta = await consultar(
        identificadorInexistente
      );

      expect(respuesta.status).toBe(404);

    });

  });

  // VALIDACIONES DE REGISTRO
  describe('Validaciones de registro', () => {

    it.each([

      [
        'HU-005-CP-12',
        'nombre vacío',
        'first_name',
        '',
      ],

      [
        'HU-005-CP-13',
        'apellido vacío',
        'last_name',
        '',
      ],

      [
        'HU-005-CP-14',
        'DNI de 7 dígitos',
        'numero_documento',
        '1234567',
      ],

      [
        'HU-005-CP-15',
        'DNI de ceros',
        'numero_documento',
        '00000000',
      ],

      [
        'HU-005-CP-16',
        'correo inválido',
        'email',
        'miguel@',
      ],

      [
        'HU-005-CP-17',
        'contraseña corta',
        'password',
        'Test123',
      ],

      [
        'HU-005-CP-18',
        'especialidad ausente',
        'specialty',
        undefined,
      ],

      [
        'HU-005-CP-19',
        'especialidad vacía',
        'specialty',
        '',
      ],

      [
        'HU-005-CP-20',
        'especialidad de un carácter',
        'specialty',
        'A',
      ],

      [
        'HU-005-CP-21',
        'teléfono inválido',
        'phone',
        '800000004',
      ],

      [
        'HU-005-CP-22',
        'menor de edad',
        'date_of_birth',
        `${new Date().getFullYear() - 10}-03-10`,
      ],

      [
        'HU-005-CP-23',
        'fecha inexistente',
        'date_of_birth',
        '1995-02-30',
      ],

    ])('%s: Rechaza %s', async (
      codigo,
      nombreCaso,
      campo,
      valor
    ) => {

      const datos = datosEntrenador({
        [campo]: valor,
      });

      const respuesta = await registrar(datos);

      expect(respuesta.status).toBe(400);

      expect(respuesta.body.details).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            field: campo,
          }),
        ])
      );

    });

    it('HU-005-CP-24: Rechaza un correo duplicado', async () => {

      const { usuario } = await crearEntrenador();

      const respuesta = await registrar(
        datosEntrenador({
          email: usuario.email,
        })
      );

      expect(respuesta.status).toBe(409);

      expect(respuesta.body.error)
        .toMatch(/correo/i);

    });

    it('HU-005-CP-25: Rechaza un DNI duplicado', async () => {

      const { usuario } = await crearEntrenador();

      const respuesta = await registrar(
        datosEntrenador({
          numero_documento:
            usuario.numero_documento,
        })
      );

      expect(respuesta.status).toBe(409);

      expect(respuesta.body.error)
        .toMatch(/documento/i);

    });

  });

  // EDICIÓN Y ESTADO
  describe('Edición y estado', () => {

    it('HU-005-CP-26: Actualiza datos personales y especialidad y verifica persistencia', async () => {

      const { usuario } = await crearEntrenador();

      // Datos que serán modificados.

      const cambios = {
        first_name: 'Alejandro Jose',
        specialty: 'Pilates',
        phone: '900000003',
      };

      const respuesta = await actualizar(
        usuario.id,
        cambios
      );

      expect(respuesta.status).toBe(200);

      expect(respuesta.body.user).toMatchObject({
        id: usuario.id,
        role: 'TRAINER',
        ...cambios,
      });

      // Consultar los datos actualizados.

      const consulta = await consultar(usuario.id);

      expect(consulta.status).toBe(200);

      // Resultado esperado.

      const resultadoEsperado = {
        Nombres: 'Alejandro Jose',
        Especialidad: 'Pilates',
        Celular: '900000003',
      };

      // Resultado obtenido.

      const resultadoObtenido = {
        Nombres: consulta.body.user.first_name,
        Especialidad: consulta.body.user.specialty,
        Celular: consulta.body.user.phone,
      };

      console.log(
        'HU-005-CP-26 | Datos originales:',
        {
          Nombres: 'Alejandro',
          Especialidad: 'Yoga',
          Celular: '900000001',
        }
      );

      console.log(
        'HU-005-CP-26 | Resultado esperado:',
        resultadoEsperado
      );

      console.log(
        'HU-005-CP-26 | Resultado obtenido:',
        resultadoObtenido
      );

      expect(resultadoObtenido).toEqual(
        resultadoEsperado
      );

      expect(consulta.body.user).toMatchObject({
        id: usuario.id,
        role: 'TRAINER',
        ...cambios,
      });

    });

    it('HU-005-CP-27: Rechaza una especialidad inválida al editar', async () => {

      const { usuario } = await crearEntrenador();

      const respuesta = await actualizar(
        usuario.id,
        {
          specialty: '',
        }
      );

      expect(respuesta.status).toBe(400);

      const consulta = await consultar(usuario.id);

      expect(consulta.status).toBe(200);

      expect(consulta.body.user.specialty)
        .toBe('Yoga');

    });

    it('HU-005-CP-28: Rechaza la edición con DNI duplicado', async () => {

      const { usuario: entrenadorUno } =
        await crearEntrenador();

      const { usuario: entrenadorDos } =
        await crearEntrenador();

      const respuesta = await actualizar(
        entrenadorDos.id,
        {
          numero_documento:
            entrenadorUno.numero_documento,
        }
      );

      expect(respuesta.status).toBe(409);

      const consulta = await consultar(
        entrenadorDos.id
      );

      expect(consulta.status).toBe(200);

      expect(consulta.body.user.numero_documento)
        .toBe(entrenadorDos.numero_documento);

    });

    it('HU-005-CP-29: Desactiva y reactiva la cuenta, verifica persistencia y acceso', async () => {

      const { usuario, datos } =
        await crearEntrenador();

      const iniciarSesion = () =>
        api.post('/api/auth/login')
          .send({
            email: datos.email,
            password: datos.password,
          });

      // Comprobar el acceso inicial.

      const sesionInicial = await iniciarSesion();

      expect(sesionInicial.status).toBe(200);

      expect(sesionInicial.body.access_token)
        .toBeTruthy();

      // Desactivar al entrenador.

      const desactivacion = await actualizar(
        usuario.id,
        {
          is_active: false,
        }
      );

      expect(desactivacion.status).toBe(200);

      expect(desactivacion.body.user.is_active)
        .toBe(false);

      const cuentaInactiva = await consultar(
        usuario.id
      );

      expect(cuentaInactiva.status).toBe(200);

      expect(cuentaInactiva.body.user.is_active)
        .toBe(false);

      // Comprobar que no puede iniciar sesión.

      const accesoDenegado = await iniciarSesion();

      expect(accesoDenegado.status).toBe(403);

      // Comprobar que la sesión anterior
      // tampoco permite el acceso.

      const sesionAnterior = await api
        .get('/api/auth/me')
        .set({
          Authorization:
            `Bearer ${sesionInicial.body.access_token}`,
        });

      expect(sesionAnterior.status).toBe(403);

      // Reactivar al entrenador.

      const reactivacion = await actualizar(
        usuario.id,
        {
          is_active: true,
        }
      );

      expect(reactivacion.status).toBe(200);

      expect(reactivacion.body.user.is_active)
        .toBe(true);

      const cuentaActiva = await consultar(
        usuario.id
      );

      expect(cuentaActiva.status).toBe(200);

      expect(cuentaActiva.body.user.is_active)
        .toBe(true);

      // Comprobar que recuperó el acceso.

      const accesoRecuperado = await iniciarSesion();

      expect(accesoRecuperado.status).toBe(200);

      expect(accesoRecuperado.body.user.id)
        .toBe(usuario.id);

    });

  });

});
