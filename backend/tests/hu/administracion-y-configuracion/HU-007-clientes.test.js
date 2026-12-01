
import {
  describe, it, expect, beforeAll, afterAll
} from 'vitest';

import { randomInt, randomUUID } from 'node:crypto';

import {
  api,
  getManagerAuth as autenticarGerente,
  deleteTestUser as eliminarUsuarioPrueba,
  closeDb as cerrarBaseDatos,
} from '../../helpers.js';

import { pool } from '../../../src/db/index.js';

describe('HU-007 - Consultar y filtrar clientes', () => {

  let gerente;
  let recepcionista;
  let juan;
  let ana;
  let luis;
  let plan;

  const usuariosCreados = new Set();

  const rutaUsuarios = '/api/users';
  const rutaMembresias = '/api/memberships';

  // DATOS BASE DE CLIENTES

  const datosCliente = (nombres, apellidos) => ({
    first_name: nombres,
    last_name: apellidos,
    tipo_documento: 'dni',
    numero_documento: String(
      randomInt(10000000, 100000000)
    ),
    email: `hu007-${randomUUID()}@gymtest.com`,
    password: 'TestPassword123!',
    phone: '987654321',
    date_of_birth: '1998-04-12',
    acceptTerms: true,
  });

  const crearCliente = async (nombres, apellidos) => {
    const datos = datosCliente(nombres, apellidos);

    const respuesta = await api.post('/api/auth/register')
      .send(datos);

    if (respuesta.body.user?.id) {
      usuariosCreados.add(respuesta.body.user.id);
    }

    expect(respuesta.status).toBe(201);
    expect(respuesta.body.user.id).toBeDefined();

    const sesion = await api.post('/api/auth/login')
      .send({
        email: datos.email,
        password: datos.password,
      });

    expect(sesion.status).toBe(200);
    expect(sesion.body.access_token).toBeTruthy();

    return {
      datos,
      usuario: respuesta.body.user,
      headers: {
        Authorization: `Bearer ${sesion.body.access_token}`,
      },
    };
  };

  const cabecerasRol = rol =>
    rol === 'Gerente'
      ? gerente.headers
      : recepcionista.headers;

  const consultarPerfil = (
    identificador,
    cabeceras = gerente.headers
  ) => api.get(`${rutaUsuarios}/${identificador}`)
    .set(cabeceras);

  const buscar = (
    termino,
    cabeceras = gerente.headers
  ) => api.get(`${rutaUsuarios}/search`)
    .set(cabeceras)
    .query(
      termino === undefined ? {} : { q: termino }
    );

  const consultarHistorial = (
    identificador,
    cabeceras = gerente.headers
  ) => api.get(rutaMembresias)
    .query({ user_id: identificador })
    .set(cabeceras);

  const presentarCliente = usuario => ({
    Nombres: usuario.first_name,
    Apellidos: usuario.last_name,
    DNI: usuario.numero_documento,
    Correo: usuario.email,
    Rol: usuario.role === 'CLIENT'
      ? 'Cliente'
      : usuario.role,
  });

  const presentarMembresia = membresia => ({
    Plan: membresia.plan_name,
    Estado: {
      ACTIVE: 'Activa',
      EXPIRED: 'Vencida',
      CANCELLED: 'Cancelada',
    }[membresia.status] || membresia.status,
    Inicio: membresia.start_date,
    Fin: membresia.end_date,
  });

  const mostrar = (codigo, entrada, esperado, obtenido) => {
    console.log(`${codigo} | Datos de entrada:`, entrada);
    console.log(`${codigo} | Resultado esperado:`, esperado);
    console.log(`${codigo} | Resultado obtenido:`, obtenido);
  };

  const caso = (numero, titulo, ejecutar) => {
    it(
      `HU-007-CP-${String(numero).padStart(2, '0')}: ${titulo}`,
      ejecutar
    );
  };

  // PREPARACIÓN

  beforeAll(async () => {

    gerente = await autenticarGerente();

    // Juan tiene una membresía activa y una vencida.
    juan = await crearCliente('Juan', 'Pérez');

    // Ana tiene solamente una membresía vencida.
    ana = await crearCliente('Ana', 'Torres');

    // Luis nunca ha contratado una membresía.
    luis = await crearCliente('Luis', 'Rojas');

    // Recepcionista temporal.

    const datosRecepcionista = {
      first_name: 'Rosa',
      last_name: 'Díaz',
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

    const registroRecepcionista = await api
      .post(rutaUsuarios)
      .set(gerente.headers)
      .send(datosRecepcionista);

    if (registroRecepcionista.body.user?.id) {
      usuariosCreados.add(
        registroRecepcionista.body.user.id
      );
    }

    expect(registroRecepcionista.status).toBe(201);

    const sesion = await api.post('/api/auth/login')
      .send({
        email: datosRecepcionista.email,
        password: datosRecepcionista.password,
      });

    expect(sesion.status).toBe(200);
    expect(sesion.body.access_token).toBeTruthy();

    recepcionista = {
      usuario: registroRecepcionista.body.user,
      headers: {
        Authorization: `Bearer ${sesion.body.access_token}`,
      },
    };

    // Plan temporal de 30 días.

    const datosPlan = {
      name: `Plan HU007 ${randomUUID()}`,
      description: 'Plan exclusivo para pruebas HU-007',
      price: 100,
      duration_days: 30,
      is_active: true,
    };

    const respuestaPlan = await api.post('/api/plans')
      .set(gerente.headers)
      .send(datosPlan);

    plan = respuestaPlan.body.plan;

    expect(respuestaPlan.status).toBe(201);
    expect(plan?.id).toBeTruthy();

    // Crear las membresías temporales.
    // Todas las fechas se calculan en hora de Lima.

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
      juan.usuario.id,
      ana.usuario.id,
      plan.id,
    ]);

  }, 30000);

  // LIMPIEZA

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

    } finally {
      try {
        for (const identificador of usuariosCreados) {
          await eliminarUsuarioPrueba(identificador);
        }
      } finally {
        await cerrarBaseDatos();
      }
    }
  }, 30000);

  // AUTENTICACIÓN Y PERMISOS

  describe('Autenticación y permisos', () => {

    caso(1, 'Rechaza consultas sin autenticación', async () => {

      expect(
        (await api.get(rutaUsuarios)).status
      ).toBe(401);

      expect(
        (await consultarPerfil(juan.usuario.id, {})).status
      ).toBe(401);

      expect(
        (await consultarHistorial(juan.usuario.id, {})).status
      ).toBe(401);

      expect(
        (await buscar(juan.datos.numero_documento, {})).status
      ).toBe(401);

    });

    caso(2, 'Impide al cliente acceder al listado administrativo', async () => {
      const respuesta = await api.get(rutaUsuarios)
        .set(luis.headers);

      expect(respuesta.status).toBe(403);
    });

    caso(3, 'Impide al cliente consultar el perfil de otro cliente', async () => {
      const respuesta = await consultarPerfil(
        juan.usuario.id,
        luis.headers
      );

      expect(respuesta.status).toBe(403);
    });

    caso(4, 'Impide al cliente consultar el historial administrativo', async () => {
      const respuesta = await consultarHistorial(
        juan.usuario.id,
        luis.headers
      );

      expect(respuesta.status).toBe(403);
    });

    caso(5, 'Impide al cliente utilizar la búsqueda administrativa', async () => {
      const respuesta = await buscar(
        juan.datos.numero_documento,
        luis.headers
      );

      expect(respuesta.status).toBe(403);
    });

  });

  // LISTADO Y CONSULTA

  describe('Listado y consulta de clientes', () => {

    const comprobarListado = async (rol, codigo) => {
      const respuesta = await api.get(rutaUsuarios)
        .set(cabecerasRol(rol));

      expect(respuesta.status).toBe(200);

      const clientes = respuesta.body.users.filter(
        usuario => usuario.role === 'CLIENT'
      );

      expect(clientes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: juan.usuario.id,
            first_name: 'Juan',
            last_name: 'Pérez',
            role: 'CLIENT',
          }),
          expect.objectContaining({
            id: ana.usuario.id,
            first_name: 'Ana',
            last_name: 'Torres',
            role: 'CLIENT',
          }),
          expect.objectContaining({
            id: luis.usuario.id,
            first_name: 'Luis',
            last_name: 'Rojas',
            role: 'CLIENT',
          }),
        ])
      );

      const esperado = [
        'Juan Pérez',
        'Ana Torres',
        'Luis Rojas',
      ];

      const obtenido = [
        juan.usuario.id,
        ana.usuario.id,
        luis.usuario.id,
      ].map(id => {
        const cliente = clientes.find(
          usuario => usuario.id === id
        );

        return `${cliente?.first_name} ${cliente?.last_name}`;
      });

      mostrar(
        codigo,
        { RolConsulta: rol },
        esperado,
        obtenido
      );

      expect(obtenido).toEqual(esperado);
    };

    caso(6, 'Permite listar clientes al gerente', async () => {
      await comprobarListado('Gerente', 'HU-007-CP-06');
    });

    caso(7, 'Permite listar clientes al recepcionista', async () => {
      await comprobarListado(
        'Recepcionista', 'HU-007-CP-07'
      );
    });

    caso(8, 'El recepcionista solo recibe usuarios con rol Cliente', async () => {
      const respuesta = await api.get(rutaUsuarios)
        .set(recepcionista.headers);

      expect(respuesta.status).toBe(200);
      expect(respuesta.body.users.length).toBeGreaterThan(0);

      expect(
        respuesta.body.users.every(
          usuario => usuario.role === 'CLIENT'
        )
      ).toBe(true);
    });

    const comprobarPerfil = async (rol, codigo) => {

      const respuesta = await consultarPerfil(
        juan.usuario.id,
        cabecerasRol(rol)
      );

      expect(respuesta.status).toBe(200);

      const esperado = {
        id: juan.usuario.id,
        first_name: 'Juan',
        last_name: 'Pérez',
        email: juan.datos.email,
        numero_documento: juan.datos.numero_documento,
        role: 'CLIENT',
      };

      mostrar(
        codigo,
        { Cliente: 'Juan Pérez', RolConsulta: rol },
        presentarCliente(esperado),
        presentarCliente(respuesta.body.user)
      );

      expect(respuesta.body.user).toMatchObject(esperado);

      expect(respuesta.body.user)
        .not.toHaveProperty('password');

      expect(respuesta.body.user)
        .not.toHaveProperty('supabase_user_id');
    };

    caso(9, 'Permite consultar el perfil de un cliente al gerente', async () => {
      await comprobarPerfil('Gerente', 'HU-007-CP-09');
    });

    caso(10, 'Permite consultar el perfil de un cliente al recepcionista', async () => {
      await comprobarPerfil(
        'Recepcionista', 'HU-007-CP-10'
      );
    });

    caso(11, 'Consulta un cliente inexistente', async () => {

      const identificador =
        `USR-${randomUUID().slice(0, 18)}`;

      const respuesta = await consultarPerfil(identificador);

      expect(respuesta.status).toBe(404);
      expect(respuesta.body.error).toMatch(/no encontrado/i);

    });

  });

  // BÚSQUEDA POR DOCUMENTO

  describe('Búsqueda por documento', () => {

    const comprobarBusqueda = async (rol, codigo) => {
      const documento = juan.datos.numero_documento;

      const respuesta = await buscar(
        documento,
        cabecerasRol(rol)
      );

      expect(respuesta.status).toBe(200);
      expect(respuesta.body.users).toHaveLength(1);

      expect(respuesta.body.users[0]).toMatchObject({
        id: juan.usuario.id,
        first_name: 'Juan',
        last_name: 'Pérez',
        numero_documento: documento,
        role: 'CLIENT',
      });

      const encontrado = respuesta.body.users[0];

      const esperado = {
        Nombres: 'Juan',
        Apellidos: 'Pérez',
        DNI: documento,
        Rol: 'Cliente',
      };

      const obtenido = {
        Nombres: encontrado.first_name,
        Apellidos: encontrado.last_name,
        DNI: encontrado.numero_documento,
        Rol: encontrado.role === 'CLIENT'
          ? 'Cliente'
          : encontrado.role,
      };

      mostrar(
        codigo,
        { DNI: documento, RolConsulta: rol },
        esperado,
        obtenido
      );

      expect(obtenido).toEqual(esperado);
    };

    caso(12, 'Permite buscar un cliente por DNI al gerente', async () => {
      await comprobarBusqueda(
        'Gerente', 'HU-007-CP-12'
      );
    });

    caso(13, 'Permite buscar un cliente por DNI al recepcionista', async () => {
      await comprobarBusqueda(
        'Recepcionista', 'HU-007-CP-13'
      );
    });

    caso(14, 'Devuelve una lista vacía si no hay coincidencias', async () => {
      const termino = `NO-${randomUUID()}`;

      const respuesta = await buscar(termino);

      expect(respuesta.status).toBe(200);
      expect(respuesta.body.users).toEqual([]);

      mostrar(
        'HU-007-CP-14',
        { Busqueda: termino },
        [],
        respuesta.body.users
      );
    });

    caso(15, 'Rechaza una búsqueda sin término', async () => {
      const respuesta = await buscar(undefined);
      expect(respuesta.status).toBe(400);
    });

    caso(16, 'Rechaza una búsqueda con espacios en blanco', async () => {
      const respuesta = await buscar('   ');
      expect(respuesta.status).toBe(400);
    });

  });

  // HISTORIAL Y ESTADO DE MEMBRESÍAS

  describe('Historial y estado de membresías', () => {

    const comprobarHistorial = async (rol, codigo) => {

      const respuesta = await consultarHistorial(
        juan.usuario.id,
        cabecerasRol(rol)
      );

      expect(respuesta.status).toBe(200);
      expect(respuesta.body.memberships).toHaveLength(2);

      expect(respuesta.body.memberships).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            user_id: juan.usuario.id,
            plan_id: plan.id,
            plan_name: plan.name,
            status: 'ACTIVE',
          }),
          expect.objectContaining({
            user_id: juan.usuario.id,
            plan_id: plan.id,
            plan_name: plan.name,
            status: 'EXPIRED',
          }),
        ])
      );

      expect(
        respuesta.body.memberships.every(
          membresia => membresia.user_id === juan.usuario.id
        )
      ).toBe(true);

      const esperado = [
        { Plan: plan.name, Estado: 'Activa' },
        { Plan: plan.name, Estado: 'Vencida' },
      ];

      const obtenido = ['ACTIVE', 'EXPIRED'].map(estado => {
        const membresia = respuesta.body.memberships.find(
          registro => registro.status === estado
        );

        return {
          Plan: membresia?.plan_name,
          Estado: estado === 'ACTIVE'
            ? 'Activa'
            : 'Vencida',
        };
      });

      mostrar(
        codigo,
        { Cliente: 'Juan Pérez', RolConsulta: rol },
        esperado,
        obtenido
      );

      expect(obtenido).toEqual(esperado);
    };

    caso(17, 'Permite consultar el historial al gerente', async () => {
      await comprobarHistorial(
        'Gerente', 'HU-007-CP-17'
      );
    });

    caso(18, 'Permite consultar el historial al recepcionista', async () => {
      await comprobarHistorial(
        'Recepcionista', 'HU-007-CP-18'
      );
    });

    caso(19, 'Devuelve las fechas de vigencia de la membresía activa', async () => {

      const respuesta = await consultarHistorial(
        juan.usuario.id
      );

      expect(respuesta.status).toBe(200);

      const activa = respuesta.body.memberships.find(
        membresia => membresia.status === 'ACTIVE'
      );

      expect(activa).toBeDefined();
      expect(activa.start_date).toBeTruthy();
      expect(activa.end_date).toBeTruthy();

      expect(
        new Date(activa.end_date).getTime()
      ).toBeGreaterThan(
        new Date(activa.start_date).getTime()
      );

      mostrar(
        'HU-007-CP-19',
        { Cliente: 'Juan Pérez' },
        {
          Estado: 'Activa',
          FechasValidas: true,
        },
        {
          ...presentarMembresia(activa),
          FechasValidas:
            new Date(activa.end_date) >
            new Date(activa.start_date),
        }
      );

    });

    caso(20, 'Identifica un cliente con membresía vencida', async () => {

      const respuesta = await consultarHistorial(
        ana.usuario.id
      );

      expect(respuesta.status).toBe(200);
      expect(respuesta.body.memberships).toHaveLength(1);

      expect(respuesta.body.memberships[0].status)
        .toBe('EXPIRED');

      expect(
        respuesta.body.memberships.some(
          membresia => membresia.status === 'ACTIVE'
        )
      ).toBe(false);

      mostrar(
        'HU-007-CP-20',
        { Cliente: 'Ana Torres' },
        { Membresias: 1, Estado: 'Vencida' },
        {
          Membresias: respuesta.body.memberships.length,
          Estado: presentarMembresia(
            respuesta.body.memberships[0]
          ).Estado,
        }
      );

    });

    caso(21, 'Devuelve un historial vacío para un cliente sin membresías', async () => {

      const respuesta = await consultarHistorial(
        luis.usuario.id
      );

      expect(respuesta.status).toBe(200);

      mostrar(
        'HU-007-CP-21',
        { Cliente: 'Luis Rojas' },
        [],
        respuesta.body.memberships
      );

      expect(respuesta.body.memberships).toEqual([]);

    });

    caso(22, 'Proporciona datos para distinguir clientes con y sin membresía activa', async () => {

      const respuesta = await api.get(rutaMembresias)
        .set(gerente.headers);

      expect(respuesta.status).toBe(200);

      const identificadoresActivos = new Set(
        respuesta.body.memberships
          .filter(
            membresia => membresia.status === 'ACTIVE'
          )
          .map(membresia => membresia.user_id)
      );

      const esperado = [
        { Cliente: 'Juan Pérez', MembresiaActiva: true },
        { Cliente: 'Ana Torres', MembresiaActiva: false },
        { Cliente: 'Luis Rojas', MembresiaActiva: false },
      ];

      const obtenido = [
        juan, ana, luis
      ].map(cliente => ({
        Cliente:
          `${cliente.datos.first_name} ${cliente.datos.last_name}`,
        MembresiaActiva: identificadoresActivos.has(
          cliente.usuario.id
        ),
      }));

      mostrar(
        'HU-007-CP-22',
        'Juan con activa, Ana con vencida y Luis sin membresías',
        esperado,
        obtenido
      );

      expect(obtenido).toEqual(esperado);

    });

    it('HU-007-CP-23: Impide al gerente y al recepcionista editar datos personales, rol, correo o contraseña de un cliente', async () => {
      const targetId = juan.usuario.id;

for (const actor of [gerente, recepcionista]) {
        const resData = await api
          .patch(`${rutaUsuarios}/${targetId}`)
          .set(actor.headers)
          .send({ first_name: 'Editado', phone: '911223344' });
        expect(resData.status).toBe(403);

        const resRole = await api
          .patch(`${rutaUsuarios}/${targetId}`)
          .set(actor.headers)
          .send({ role: 'RECEPTIONIST' });
        expect(resRole.status).toBe(403);

        const resEmail = await api
          .patch(`${rutaUsuarios}/${targetId}/email`)
          .set(actor.headers)
          .send({ email: `blocked_${Date.now()}@gymtest.com` });
        expect(resEmail.status).toBe(403);

        const resPass = await api
          .patch(`${rutaUsuarios}/${targetId}/password`)
          .set(actor.headers)
          .send({ new_password: 'NewPassword123!' });
        expect(resPass.status).toBe(403);
      }
    });

  });

});
