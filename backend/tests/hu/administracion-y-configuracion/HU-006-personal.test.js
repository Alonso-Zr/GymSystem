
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

describe('HU-006 - Gestión de personal', () => {

  let gerente;
  let cliente;
  let recepcionista;

  const usuariosCreados = new Set();
  const rutaUsuarios = '/api/users';

  // DATOS BASE DE PRUEBA

  const datosPersonal = (cambios = {}) => ({
    first_name: 'Diego',
    last_name: 'Ramírez López',
    tipo_documento: 'dni',
    numero_documento: String(
      randomInt(10000000, 100000000)
    ),
    email: `hu006-${randomUUID()}@gymtest.com`,
    password: 'TestGym123!',
    phone: '900000005',
    date_of_birth: '1995-04-12',
    role: 'RECEPTIONIST',
    ...cambios,
  });

  const datosCamila = {
    first_name: 'Camila',
    last_name: 'Vargas Flores',
    role: 'MANAGER',
  };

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

  const crearPersonal = async (cambios = {}) => {
    const datos = datosPersonal(cambios);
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
  ) => api.get(`${rutaUsuarios}/${identificador}`)
    .set(cabeceras);

  const actualizar = (
    identificador,
    cambios,
    cabeceras = gerente.headers
  ) => api.patch(`${rutaUsuarios}/${identificador}`)
    .set(cabeceras)
    .send(cambios);

  const iniciarSesion = datos =>
    api.post('/api/auth/login').send({
      email: datos.email,
      password: datos.password,
    });

  const cabecerasSesion = token => ({
    Authorization: `Bearer ${token}`,
  });

  const presentar = usuario => ({
    Nombres: usuario.first_name,
    Apellidos: usuario.last_name,
    DNI: usuario.numero_documento,
    Correo: usuario.email,
    Celular: usuario.phone,
    Nacimiento: usuario.date_of_birth,
    Rol: {
      MANAGER: 'Gerente',
      RECEPTIONIST: 'Recepcionista',
      CLIENT: 'Cliente',
      TRAINER: 'Entrenador',
    }[usuario.role] || usuario.role,
    Estado: usuario.is_active
      ? 'Activo'
      : 'Inactivo',
  });

  const mostrar = (codigo, entrada, esperado, obtenido) => {
    console.log(`${codigo} | Datos de entrada:`, entrada);
    console.log(`${codigo} | Resultado esperado:`, esperado);
    console.log(`${codigo} | Resultado obtenido:`, obtenido);
  };

  const caso = (numero, titulo, ejecutar) => {
    it(
      `HU-006-CP-${String(numero).padStart(2, '0')}: ${titulo}`,
      ejecutar
    );
  };

  // PREPARACIÓN Y LIMPIEZA

  beforeAll(async () => {
    gerente = await autenticarGerente();
    cliente = await crearClientePrueba();

    if (cliente.user?.id) {
      usuariosCreados.add(cliente.user.id);
    }

    expect(cliente.token).toBeTruthy();

    const { datos, usuario } = await crearPersonal();
    const sesion = await iniciarSesion(datos);

    expect(sesion.status).toBe(200);
    expect(sesion.body.access_token).toBeTruthy();

    recepcionista = {
      datos,
      usuario,
      headers: cabecerasSesion(sesion.body.access_token),
    };
  }, 30000);

  afterAll(async () => {
    try {
      for (const identificador of usuariosCreados) {
        await eliminarUsuarioPrueba(identificador);
      }
    } finally {
      await cerrarBaseDatos();
    }
  }, 30000);

  // AUTENTICACIÓN Y PERMISOS

  describe('Autenticación y permisos', () => {

    caso(1, 'Rechaza consultas y registros sin autenticación', async () => {
      expect((await api.get(rutaUsuarios)).status).toBe(401);
      expect(
        (await registrar(datosPersonal(), {})).status
      ).toBe(401);
    });

    caso(2, 'Impide al cliente consultar y registrar personal', async () => {
      const listado = await api.get(rutaUsuarios)
        .set(cliente.headers);

      const registro = await registrar(
        datosPersonal(), cliente.headers
      );

      expect(listado.status).toBe(403);
      expect(registro.status).toBe(403);
    });

    caso(3, 'Impide al recepcionista registrar recepcionistas', async () => {
      const respuesta = await registrar(
        datosPersonal({ role: 'RECEPTIONIST' }),
        recepcionista.headers
      );

      expect(respuesta.status).toBe(403);
    });

    caso(4, 'Impide al recepcionista registrar gerentes', async () => {
      const respuesta = await registrar(
        datosPersonal({ role: 'MANAGER' }),
        recepcionista.headers
      );

      expect(respuesta.status).toBe(403);
    });

    caso(5, 'El recepcionista únicamente puede listar clientes', async () => {
      const respuesta = await api.get(rutaUsuarios)
        .set(recepcionista.headers);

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
          persona => persona.id === recepcionista.usuario.id
        )
      ).toBe(false);

      expect(
        respuesta.body.users.every(
          persona => persona.role === 'CLIENT'
        )
      ).toBe(true);
    });

    caso(6, 'Impide consultar o modificar otro integrante del personal', async () => {
      const { usuario } = await crearPersonal();

      for (const cabeceras of [
        cliente.headers,
        recepcionista.headers,
      ]) {
        expect(
          (await consultar(usuario.id, cabeceras)).status
        ).toBe(403);

        expect(
          (await actualizar(
            usuario.id,
            { phone: '900000007' },
            cabeceras
          )).status
        ).toBe(403);
      }

      const consulta = await consultar(usuario.id);

      expect(consulta.status).toBe(200);
      expect(consulta.body.user.phone).toBe('900000005');
    });

    caso(7, 'Impide al recepcionista asignarse privilegios de gerente', async () => {
      const respuesta = await actualizar(
        recepcionista.usuario.id,
        { role: 'MANAGER' },
        recepcionista.headers
      );

      expect(respuesta.status).toBe(403);

      const consulta = await consultar(
        recepcionista.usuario.id
      );

      expect(consulta.status).toBe(200);
      expect(consulta.body.user.role).toBe('RECEPTIONIST');
    });

    caso(8, 'Impide al gerente cambiar su propio rol o desactivar su cuenta', async () => {
      const { usuario, datos } =
        await crearPersonal(datosCamila);

      const sesion = await iniciarSesion(datos);

      expect(sesion.status).toBe(200);
      expect(sesion.body.access_token).toBeTruthy();

      const cabeceras = cabecerasSesion(
        sesion.body.access_token
      );

      expect(
        (await actualizar(
          usuario.id,
          { role: 'RECEPTIONIST' },
          cabeceras
        )).status
      ).toBe(403);

      expect(
        (await actualizar(
          usuario.id,
          { is_active: false },
          cabeceras
        )).status
      ).toBe(403);

      const consulta = await consultar(usuario.id);

      expect(consulta.status).toBe(200);

      expect(consulta.body.user).toMatchObject({
        role: 'MANAGER',
        is_active: true,
      });
    });

  });

  // REGISTRO Y CONSULTA

  describe('Registro y consulta de personal', () => {

    const comprobarRegistro = async (
      codigo, entrada
    ) => {

      const { datos, usuario } =
        await crearPersonal(entrada);

      const esperado = {
        first_name: entrada.first_name,
        last_name: entrada.last_name,
        email: datos.email,
        tipo_documento: 'dni',
        numero_documento: datos.numero_documento,
        phone: '900000005',
        date_of_birth: '1995-04-12',
        role: entrada.role,
        is_active: true,
      };

      expect(usuario).toMatchObject(esperado);

      const consulta = await consultar(usuario.id);

      expect(consulta.status).toBe(200);

      mostrar(
        codigo,
        presentar({ ...datos, is_active: true }),
        presentar(esperado),
        presentar(consulta.body.user)
      );

      expect(consulta.body.user).toMatchObject({
        id: usuario.id,
        ...esperado,
      });
    };

    caso(9, 'Registra correctamente a un recepcionista', async () => {
      await comprobarRegistro('HU-006-CP-09', {
        first_name: 'Diego',
        last_name: 'Ramírez López',
        role: 'RECEPTIONIST',
      });
    });

    caso(10, 'Registra correctamente a un gerente', async () => {
      await comprobarRegistro('HU-006-CP-10', {
        first_name: 'Camila',
        last_name: 'Vargas Flores',
        role: 'MANAGER',
      });
    });

    caso(11, 'Registra personal sin teléfono', async () => {
      const { usuario } = await crearPersonal({
        phone: undefined,
      });

      expect(usuario.phone).toBeNull();

      const consulta = await consultar(usuario.id);

      expect(consulta.status).toBe(200);
      expect(consulta.body.user.phone).toBeNull();
    });

    caso(12, 'El gerente puede consultar personal con distintos roles', async () => {
      const { usuario: diego } = await crearPersonal();
      const { usuario: camila } =
        await crearPersonal(datosCamila);

      const respuesta = await api.get(rutaUsuarios)
        .set(gerente.headers);

      expect(respuesta.status).toBe(200);

      expect(respuesta.body.users).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: diego.id,
            first_name: 'Diego',
            last_name: 'Ramírez López',
            role: 'RECEPTIONIST',
          }),
          expect.objectContaining({
            id: camila.id,
            first_name: 'Camila',
            last_name: 'Vargas Flores',
            role: 'MANAGER',
          }),
        ])
      );

      const esperado = [
        { Nombres: 'Diego', Rol: 'Recepcionista' },
        { Nombres: 'Camila', Rol: 'Gerente' },
      ];

      const obtenido = [diego.id, camila.id].map(id => {
        const persona = respuesta.body.users.find(
          usuario => usuario.id === id
        );

        return {
          Nombres: persona.first_name,
          Rol: presentar(persona).Rol,
        };
      });

      mostrar('HU-006-CP-12', esperado, esperado, obtenido);
      expect(obtenido).toEqual(esperado);
    });

  });

  // VALIDACIONES DE REGISTRO

  describe('Validaciones de registro', () => {

    const casosInvalidos = [
      [13, 'nombre vacío', 'first_name', '', 'Nombres'],
      [14, 'apellido vacío', 'last_name', '', 'Apellidos'],
      [15, 'DNI inválido', 'numero_documento', '1234567', 'DNI'],
      [16, 'correo inválido', 'email', 'diego@', 'Correo'],
      [17, 'contraseña corta', 'password', 'Test123', 'Contraseña'],
      [
        18, 'menor de edad', 'date_of_birth',
        `${new Date().getFullYear() - 10}-03-10`,
        'Nacimiento',
      ],
      [19, 'rol inexistente', 'role', 'Superadministrador', 'Rol'],
      [20, 'teléfono inválido', 'phone', '800000004', 'Celular'],
    ];

    for (const [
      numero, nombre, campo, valor, etiqueta
    ] of casosInvalidos) {

      caso(numero, `Rechaza ${nombre}`, async () => {
        const respuesta = await registrar(
          datosPersonal({ [campo]: valor })
        );

        const campoDetectado = respuesta.body.details?.some(
          detalle => detalle.field === campo
        ) || false;

        mostrar(
          `HU-006-CP-${numero}`,
          { [etiqueta]: valor },
          { RegistroRechazado: true, CampoDetectado: true },
          {
            RegistroRechazado: respuesta.status === 400,
            CampoDetectado: campoDetectado,
          }
        );

        expect(respuesta.status).toBe(400);

        expect(respuesta.body.details).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ field: campo }),
          ])
        );
      });

    }

    caso(21, 'Rechaza un correo duplicado', async () => {
      const { usuario } = await crearPersonal();

      const respuesta = await registrar(
        datosPersonal({ email: usuario.email })
      );

      expect(respuesta.status).toBe(409);
      expect(respuesta.body.error).toMatch(/correo/i);
    });

    caso(22, 'Rechaza un documento duplicado', async () => {
      const { usuario } = await crearPersonal();

      const respuesta = await registrar(
        datosPersonal({
          numero_documento: usuario.numero_documento,
        })
      );

      expect(respuesta.status).toBe(409);
      expect(respuesta.body.error).toMatch(/documento/i);
    });

  });

  // EDICIÓN, ROLES Y ESTADOS

  describe('Edición, roles y estados', () => {

    caso(23, 'Actualiza nombres, apellidos y teléfono y verifica persistencia', async () => {
      const { usuario } = await crearPersonal();

      const cambios = {
        first_name: 'Diego Andrés',
        last_name: 'Ramírez Torres',
        phone: '900000007',
      };

      const respuesta = await actualizar(
        usuario.id, cambios
      );

      expect(respuesta.status).toBe(200);

      expect(respuesta.body.user).toMatchObject({
        id: usuario.id,
        role: 'RECEPTIONIST',
        ...cambios,
      });

      const consulta = await consultar(usuario.id);

      expect(consulta.status).toBe(200);

      const esperado = {
        Nombres: 'Diego Andrés',
        Apellidos: 'Ramírez Torres',
        Celular: '900000007',
      };

      const obtenido = {
        Nombres: consulta.body.user.first_name,
        Apellidos: consulta.body.user.last_name,
        Celular: consulta.body.user.phone,
      };

      mostrar(
        'HU-006-CP-23',
        presentar(usuario),
        esperado,
        obtenido
      );

      expect(obtenido).toEqual(esperado);
      expect(consulta.body.user).toMatchObject(cambios);
    });

    caso(24, 'Rechaza datos inválidos durante la edición', async () => {
      const { usuario } = await crearPersonal();

      const respuesta = await actualizar(
        usuario.id, { first_name: '' }
      );

      expect(respuesta.status).toBe(400);

      const consulta = await consultar(usuario.id);

      expect(consulta.status).toBe(200);
      expect(consulta.body.user.first_name).toBe('Diego');
    });

    caso(25, 'Rechaza un DNI duplicado durante la edición', async () => {
      const { usuario: diego } = await crearPersonal();
      const { usuario: camila } =
        await crearPersonal(datosCamila);

      const respuesta = await actualizar(camila.id, {
        numero_documento: diego.numero_documento,
      });

      expect(respuesta.status).toBe(409);

      const consulta = await consultar(camila.id);

      expect(consulta.status).toBe(200);
      expect(consulta.body.user.numero_documento)
        .toBe(camila.numero_documento);
    });

    caso(26, 'Cambia el rol del personal y verifica sus permisos efectivos', async () => {
      const { usuario: diego, datos } =
        await crearPersonal();

      const { usuario: camila } =
        await crearPersonal(datosCamila);

      const sesion = await iniciarSesion(datos);

      expect(sesion.status).toBe(200);
      expect(sesion.body.access_token).toBeTruthy();

      const cabeceras = cabecerasSesion(
        sesion.body.access_token
      );

      expect(
        (await consultar(camila.id, cabeceras)).status
      ).toBe(403);

      const ascenso = await actualizar(diego.id, {
        role: 'MANAGER',
      });

      expect(ascenso.status).toBe(200);
      expect(ascenso.body.user.role).toBe('MANAGER');

      const gerenteGuardado = await consultar(diego.id);

      expect(gerenteGuardado.status).toBe(200);
      expect(gerenteGuardado.body.user.role).toBe('MANAGER');

      const accesoPermitido = await consultar(
        camila.id, cabeceras
      );

      expect(accesoPermitido.status).toBe(200);

      const descenso = await actualizar(diego.id, {
        role: 'RECEPTIONIST',
      });

      expect(descenso.status).toBe(200);
      expect(descenso.body.user.role).toBe('RECEPTIONIST');

      const recepcionistaGuardado = await consultar(diego.id);

      expect(recepcionistaGuardado.status).toBe(200);
      expect(recepcionistaGuardado.body.user.role)
        .toBe('RECEPTIONIST');

      const accesoDenegado = await consultar(
        camila.id, cabeceras
      );

      expect(accesoDenegado.status).toBe(403);

      mostrar(
        'HU-006-CP-26',
        'Diego: Recepcionista → Gerente → Recepcionista',
        {
          AccesoComoGerente: true,
          AccesoComoRecepcionista: false,
        },
        {
          AccesoComoGerente: accesoPermitido.status === 200,
          AccesoComoRecepcionista: accesoDenegado.status === 200,
        }
      );
    });

    caso(27, 'Desactiva y reactiva una cuenta del personal y verifica su acceso', async () => {
      const { usuario, datos } = await crearPersonal();

      const sesionInicial = await iniciarSesion(datos);

      expect(sesionInicial.status).toBe(200);
      expect(sesionInicial.body.access_token).toBeTruthy();

      const desactivacion = await actualizar(
        usuario.id, { is_active: false }
      );

      expect(desactivacion.status).toBe(200);
      expect(desactivacion.body.user.is_active).toBe(false);

      const inactivo = await consultar(usuario.id);

      expect(inactivo.status).toBe(200);
      expect(inactivo.body.user.is_active).toBe(false);

      expect((await iniciarSesion(datos)).status).toBe(403);

      const sesionAnterior = await api.get('/api/auth/me')
        .set(cabecerasSesion(sesionInicial.body.access_token));

      expect(sesionAnterior.status).toBe(403);

      const reactivacion = await actualizar(
        usuario.id, { is_active: true }
      );

      expect(reactivacion.status).toBe(200);
      expect(reactivacion.body.user.is_active).toBe(true);

      const activo = await consultar(usuario.id);

      expect(activo.status).toBe(200);
      expect(activo.body.user.is_active).toBe(true);

      const acceso = await iniciarSesion(datos);

      expect(acceso.status).toBe(200);
      expect(acceso.body.user.id).toBe(usuario.id);
    });

  });

});
