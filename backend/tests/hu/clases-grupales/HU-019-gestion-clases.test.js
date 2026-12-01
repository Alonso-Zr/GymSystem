import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../../../src/db/index.js';
import { getGymSettings } from '../../../src/db/settings.js';
import {
  CLASSES_URL, api, classData, cleanup, closeDb, createClass, createClient, createStaff, getManagerAuth, newTracker,
} from '../../helpers.js';

describe('HU-019 - Gestión de clases grupales', () => {
  const tracker = newTracker();
  let manager;
  let trainer;
  let otherTrainer;
  let client;
  let receptionist;

  const put = (id, body, headers = manager.headers) =>
    api.put(`${CLASSES_URL}/${id}`).set(headers).send(body);

  beforeAll(async () => {
    manager = await getManagerAuth();
    trainer = await createStaff(tracker, { first_name: 'Rosa', last_name: 'Quispe' });
    otherTrainer = await createStaff(tracker, { first_name: 'Diego', last_name: 'Salazar' });
    receptionist = await createStaff(tracker, { role: 'RECEPTIONIST', first_name: 'Lucía', last_name: 'Vega' });
    client = await createClient(tracker);
  });

  afterAll(async () => {
    await cleanup(tracker);
    await closeDb();
  });

  it('CP-01: Programar una clase con datos válidos la crea activa y con su próxima fecha', async () => {
    const res = await createClass(tracker, trainer.user.id, { nombre_clase: 'Funcional Sábado' });

    expect(res.status).toBe(201);
    expect(res.body.class).toMatchObject({
      nombre_clase: 'Funcional Sábado',
      categoria: 'basica',
      entrenador_id: trainer.user.id,
      entrenador_nombre: 'Rosa',
      sala: 'Sala 4',
      dia_semana: 6,
      hora_inicio: '07:00:00',
      hora_fin: '08:00:00',
      cupo_maximo: 10,
      estado: 'activa',
      inscritos_actuales: 0,
    });
    expect(res.body.class.id).toMatch(/^CLS-/);
    expect(new Date(`${res.body.class.proxima_fecha}T12:00:00Z`).getUTCDay()).toBe(6);
  });

  it('CP-02: Programar desde el catálogo toma el nombre y la categoría de la disciplina', async () => {
    const catalog = await api.get(`${CLASSES_URL}/catalog`).set(manager.headers);
    expect(catalog.status).toBe(200);
    const especializada = catalog.body.catalog.find((c) => c.categoria === 'especializada' && c.is_active);
    expect(especializada).toBeDefined();

    const res = await createClass(tracker, trainer.user.id, {
      catalog_id: especializada.id,
      nombre_clase: 'Nombre que se ignora',
      sala: 'Sala 5',
      hora_inicio: '09:00',
      hora_fin: '10:00',
    });

    expect(res.status).toBe(201);
    expect(res.body.class.catalog_id).toBe(especializada.id);
    expect(res.body.class.nombre_clase).toBe(especializada.nombre);
    expect(res.body.class.categoria).toBe('especializada');
  });

  it('CP-03: Sin datos obligatorios no se programa la clase', async () => {
    const empty = await api.post(CLASSES_URL).set(manager.headers).send({});
    expect(empty.status).toBe(400);

    const sinNombreNiCatalogo = classData(trainer.user.id);
    delete sinNombreNiCatalogo.nombre_clase;
    const res = await api.post(CLASSES_URL).set(manager.headers).send(sinNombreNiCatalogo);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/disciplina del catálogo o indicar el nombre/i);

    const sinEntrenador = classData(trainer.user.id);
    delete sinEntrenador.entrenador_id;
    expect((await api.post(CLASSES_URL).set(manager.headers).send(sinEntrenador)).status).toBe(400);
  });

  it('CP-04: Solo se puede asignar un usuario con rol de entrenador', async () => {
    for (const entrenadorId of [client.user.id, receptionist.user.id, 'USR-no-existe']) {
      const res = await createClass(tracker, entrenadorId, { hora_inicio: '11:00', hora_fin: '12:00' });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/entrenador seleccionado no es válido/i);
    }
  });

  it('CP-05: La sala y el día deben estar dentro de los valores permitidos', async () => {
    const casos = [{ sala: 'Sala 6' }, { sala: 'Gimnasio' }, { dia_semana: 7 }, { dia_semana: -1 }];
    for (const cambio of casos) {
      const res = await createClass(tracker, trainer.user.id, { hora_inicio: '11:00', hora_fin: '12:00', ...cambio });
      expect(res.status, JSON.stringify(cambio)).toBe(400);
    }
  });

  it('CP-06: El horario debe ser válido y estar dentro del horario de atención (RN-08)', async () => {
    const { openingTime, closingTime } = await getGymSettings();
    const antesDeAbrir = `${String(Number(openingTime.slice(0, 2)) - 1).padStart(2, '0')}:00`;

    const casos = [
      { hora_inicio: '12:00', hora_fin: '11:00' }, // fin antes del inicio
      { hora_inicio: '11:00', hora_fin: '11:00' }, // misma hora
      { hora_inicio: '25:00', hora_fin: '26:00' }, // formato inválido
      { hora_inicio: antesDeAbrir, hora_fin: openingTime }, // antes de la apertura
      { hora_inicio: closingTime, hora_fin: '23:59' }, // después del cierre
    ];
    for (const cambio of casos) {
      const res = await createClass(tracker, trainer.user.id, cambio);
      expect(res.status, JSON.stringify(cambio)).toBe(400);
    }
  });

  it('CP-07: El cupo máximo debe ser un entero entre 1 y 500 (RN-10)', async () => {
    for (const cupo of [0, -5, 501, 2.5]) {
      const res = await createClass(tracker, trainer.user.id, { hora_inicio: '11:00', hora_fin: '12:00', cupo_maximo: cupo });
      expect(res.status, `cupo ${cupo}`).toBe(400);
    }
  });

  it('CP-08: No se programa una clase que se cruza con otra en la misma sala (RN-09)', async () => {
    // Sala 4 ocupada de 07:00 a 08:00 por CP-01, con otro entrenador
    const res = await createClass(tracker, otherTrainer.user.id, { hora_inicio: '07:30', hora_fin: '08:30' });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Sala 4 ya tiene una clase/i);
    expect(res.body.conflicts.length).toBeGreaterThan(0);
  });

  it('CP-09: No se programa una clase que se cruza con otra del mismo entrenador (RN-09)', async () => {
    // El entrenador ya dicta de 07:00 a 08:00 en Sala 4; se intenta en Sala 5
    const res = await createClass(tracker, trainer.user.id, { sala: 'Sala 5', hora_inicio: '06:30', hora_fin: '07:15' });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/entrenador ya tiene una clase asignada/i);
  });

  it('CP-10: Clases contiguas o en otro día no se consideran cruce', async () => {
    const contigua = await createClass(tracker, trainer.user.id, { hora_inicio: '08:00', hora_fin: '08:45' });
    expect(contigua.status).toBe(201);

    const otroDia = await createClass(tracker, otherTrainer.user.id, { dia_semana: 0, sala: 'Sala 4', hora_inicio: '07:00', hora_fin: '08:00' });
    expect(otroDia.status).toBe(201);
  });

  describe('Edición, desactivación y eliminación', () => {
    let classId;

    beforeAll(async () => {
      const res = await createClass(tracker, otherTrainer.user.id, { sala: 'Sala 5', hora_inicio: '11:00', hora_fin: '12:00', cupo_maximo: 8 });
      expect(res.status).toBe(201);
      classId = res.body.class.id;
    });

    it('CP-11: El gerente edita horario y cupo, y los cambios persisten', async () => {
      const res = await put(classId, classData(otherTrainer.user.id, {
        sala: 'Sala 5', hora_inicio: '11:30', hora_fin: '12:30', cupo_maximo: 12,
      }));

      expect(res.status).toBe(200);
      expect(res.body.class).toMatchObject({ hora_inicio: '11:30:00', hora_fin: '12:30:00', cupo_maximo: 12 });

      const { rows } = await pool.query('SELECT hora_inicio::text, cupo_maximo FROM classes WHERE id = $1', [classId]);
      expect(rows[0]).toEqual({ hora_inicio: '11:30:00', cupo_maximo: 12 });

      // Guardar la clase en su mismo horario no la marca como cruce consigo misma
      const same = await put(classId, classData(otherTrainer.user.id, {
        sala: 'Sala 5', hora_inicio: '11:30', hora_fin: '12:30', cupo_maximo: 12,
      }));
      expect(same.status).toBe(200);
    });

    it('CP-12: Editar hacia un horario ocupado se rechaza (RN-09)', async () => {
      // Sala 5 de 09:00 a 10:00 está ocupada por la clase de CP-02
      const res = await put(classId, classData(otherTrainer.user.id, { sala: 'Sala 5', hora_inicio: '09:30', hora_fin: '10:30' }));
      expect(res.status).toBe(409);
    });

    it('CP-13: Desactivar una clase libera su horario y no se puede reactivar si ya hay cruce', async () => {
      const off = await put(classId, classData(otherTrainer.user.id, {
        sala: 'Sala 5', hora_inicio: '11:30', hora_fin: '12:30', cupo_maximo: 12, estado: 'inactiva',
      }));
      expect(off.status).toBe(200);
      expect(off.body.class.estado).toBe('inactiva');

      const ocupa = await createClass(tracker, trainer.user.id, { sala: 'Sala 5', hora_inicio: '12:00', hora_fin: '13:00' });
      expect(ocupa.status).toBe(201);

      const on = await put(classId, classData(otherTrainer.user.id, {
        sala: 'Sala 5', hora_inicio: '11:30', hora_fin: '12:30', cupo_maximo: 12, estado: 'activa',
      }));
      expect(on.status).toBe(409);
    });

    it('CP-13b: No se puede desactivar una clase con clientes inscritos; al quedar sin inscritos sí permite desactivarla', async () => {
      const targetRes = await createClass(tracker, otherTrainer.user.id, {
        sala: 'Sala 4', hora_inicio: '13:00', hora_fin: '14:00', cupo_maximo: 10,
      });
      expect(targetRes.status).toBe(201);
      const targetId = targetRes.body.class.id;

      const enroll = await api.post(`${CLASSES_URL}/${targetId}/enroll`).set(client.headers).send({});
      expect(enroll.status).toBe(201);

      const failRes = await put(targetId, classData(otherTrainer.user.id, {
        sala: 'Sala 4', hora_inicio: '13:00', hora_fin: '14:00', cupo_maximo: 10, estado: 'inactiva',
      }));
      expect(failRes.status).toBe(409);
      expect(failRes.body.error).toMatch(/participantes inscritos/i);

      const unenroll = await api.delete(`${CLASSES_URL}/${targetId}/enroll`).set(client.headers);
      expect(unenroll.status).toBe(200);

      const okRes = await put(targetId, classData(otherTrainer.user.id, {
        sala: 'Sala 4', hora_inicio: '13:00', hora_fin: '14:00', cupo_maximo: 10, estado: 'inactiva',
      }));
      expect(okRes.status).toBe(200);
      expect(okRes.body.class.estado).toBe('inactiva');
    });

    it('CP-14: No se elimina una clase con inscritos en sesiones próximas', async () => {
      const target = await createClass(tracker, trainer.user.id, { sala: 'Sala 4', hora_inicio: '10:00', hora_fin: '11:00' });
      expect(target.status).toBe(201);
      const enroll = await api.post(`${CLASSES_URL}/${target.body.class.id}/enroll`).set(client.headers).send({});
      expect(enroll.status).toBe(201);

      const res = await api.delete(`${CLASSES_URL}/${target.body.class.id}`).set(manager.headers);
      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/participantes inscritos/i);
    });

    it('CP-15: Una clase sin inscritos se elimina y deja de listarse', async () => {
      const target = await createClass(tracker, otherTrainer.user.id, { sala: 'Sala 4', hora_inicio: '12:00', hora_fin: '13:00' });
      expect(target.status).toBe(201);

      const res = await api.delete(`${CLASSES_URL}/${target.body.class.id}`).set(manager.headers);
      expect(res.status).toBe(200);
      expect(res.body.deletedId).toBe(target.body.class.id);

      const list = await api.get(CLASSES_URL).set(manager.headers);
      expect(list.body.classes.some((c) => c.id === target.body.class.id)).toBe(false);
    });

    it('CP-16: Editar o eliminar una clase inexistente responde 404', async () => {
      expect((await put('CLS-no-existe', classData(trainer.user.id))).status).toBe(404);
      expect((await api.delete(`${CLASSES_URL}/CLS-no-existe`).set(manager.headers)).status).toBe(404);
    });
  });

  it('CP-17: Solo el gerente programa, edita y elimina clases', async () => {
    const body = classData(trainer.user.id, { hora_inicio: '11:00', hora_fin: '12:00' });

    expect((await api.post(CLASSES_URL).send(body)).status).toBe(401);
    for (const actor of [client, trainer, receptionist]) {
      expect((await api.post(CLASSES_URL).set(actor.headers).send(body)).status).toBe(403);
      expect((await api.put(`${CLASSES_URL}/CLS-demo-01`).set(actor.headers).send(body)).status).toBe(403);
      expect((await api.delete(`${CLASSES_URL}/CLS-demo-01`).set(actor.headers)).status).toBe(403);
    }
  });

  describe('Catálogo de disciplinas', () => {
    const nombre = `Box HU019 ${Date.now()}`;
    let itemId;

    afterAll(async () => {
      if (itemId) {
        await pool.query('DELETE FROM classes WHERE catalog_id = $1', [itemId]);
        await pool.query('DELETE FROM class_catalog WHERE id = $1', [itemId]);
      }
    });

    it('CP-18: El gerente registra una disciplina y no se permiten nombres repetidos', async () => {
      const res = await api.post(`${CLASSES_URL}/catalog`).set(manager.headers).send({ nombre, categoria: 'especializada' });
      expect(res.status).toBe(201);
      itemId = res.body.item.id;

      const dup = await api.post(`${CLASSES_URL}/catalog`).set(manager.headers).send({ nombre, categoria: 'basica' });
      expect(dup.status).toBe(409);

      const invalid = await api.post(`${CLASSES_URL}/catalog`).set(manager.headers).send({ nombre: 'X', categoria: 'otra' });
      expect(invalid.status).toBe(400);

      expect((await api.post(`${CLASSES_URL}/catalog`).set(client.headers).send({ nombre: 'Otra', categoria: 'basica' })).status).toBe(403);
    });

    it('CP-19: Una disciplina en uso no se elimina y una desactivada no se puede programar', async () => {
      const used = await createClass(tracker, trainer.user.id, { catalog_id: itemId, sala: 'Sala 4', hora_inicio: '11:00', hora_fin: '12:00' });
      expect(used.status).toBe(201);

      const del = await api.delete(`${CLASSES_URL}/catalog/${itemId}`).set(manager.headers);
      expect(del.status).toBe(409);

      const off = await api.patch(`${CLASSES_URL}/catalog/${itemId}`).set(manager.headers).send({ is_active: false });
      expect(off.status).toBe(200);
      expect(off.body.item.is_active).toBe(false);

      const res = await createClass(tracker, otherTrainer.user.id, { catalog_id: itemId, sala: 'Sala 5', hora_inicio: '07:00', hora_fin: '08:00' });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/no existe o está inactiva/i);
    });
  });

  it('CP-20: PATCH /api/classes/:id permite actualizar un solo campo (p. ej. cupo_maximo)', async () => {
    const created = await createClass(tracker, trainer.user.id, {
      nombre_clase: 'Clase Patch Parcial',
      sala: 'Sala 4',
      hora_inicio: '15:00',
      hora_fin: '16:00',
      cupo_maximo: 10,
    });
    expect(created.status).toBe(201);

    const res = await api
      .patch(`${CLASSES_URL}/${created.body.class.id}`)
      .set(manager.headers)
      .send({ cupo_maximo: 15 });

    expect(res.status).toBe(200);
    expect(res.body.class.cupo_maximo).toBe(15);
    expect(res.body.class.nombre_clase).toBe('Clase Patch Parcial');
  });

  it('CP-21: Reducir el cupo por debajo de los inscritos de la próxima sesión se rechaza', async () => {
    const created = await createClass(tracker, trainer.user.id, {
      nombre_clase: 'Clase Cupo Minimo',
      sala: 'Sala 4',
      hora_inicio: '16:00',
      hora_fin: '17:00',
      cupo_maximo: 5,
    });
    expect(created.status).toBe(201);
    const cls = created.body.class;

    await pool.query(
      'INSERT INTO class_enrollments (id, class_id, client_id, fecha_sesion) VALUES ($1, $2, $3, $4::date)',
      [`ENR-t1-${Date.now()}`, cls.id, client.user.id, cls.proxima_fecha]
    );
    await pool.query(
      'INSERT INTO class_enrollments (id, class_id, client_id, fecha_sesion) VALUES ($1, $2, $3, $4::date)',
      [`ENR-t2-${Date.now()}`, cls.id, receptionist.user.id, cls.proxima_fecha]
    );

    const res = await api
      .patch(`${CLASSES_URL}/${cls.id}`)
      .set(manager.headers)
      .send({ cupo_maximo: 1 });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/cupo máximo/i);
  });

  it('CP-22: Los mensajes de validación de sala y campos obligatorios están en español', async () => {
    const badRoom = await createClass(tracker, trainer.user.id, {
      sala: 'Sala 99',
      hora_inicio: '17:00',
      hora_fin: '18:00',
    });
    expect(badRoom.status).toBe(400);
    expect(badRoom.body.error).toMatch(/la sala debe ser entre sala 1 y sala 5/i);

    const sinEntrenador = classData(trainer.user.id);
    delete sinEntrenador.entrenador_id;
    const noTrainer = await api.post(CLASSES_URL).set(manager.headers).send(sinEntrenador);
    expect(noTrainer.status).toBe(400);
    expect(noTrainer.body.error).toMatch(/entrenador es obligatorio/i);
  });
});
