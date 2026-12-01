import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../../../src/db/index.js';
import { newId } from '../../../src/lib/id.js';
import {
  CLASSES_URL, addDays, api, classData, cleanup, closeDb, createClass, createClient, createStaff, createTestClientUser, ensurePlan, getManagerAuth, newTracker,
} from '../../helpers.js';

describe('HU-021 - Gestión de reservas de clases', () => {
  const tracker = newTracker();
  let manager;
  let trainer;
  let classId;
  let nextDate;

  const enroll = (id, headers, body = {}) => api.post(`${CLASSES_URL}/${id}/enroll`).set(headers).send(body);
  const cancel = (id, headers, fecha) =>
    api.delete(`${CLASSES_URL}/${id}/enroll${fecha ? `?fecha_sesion=${fecha}` : ''}`).set(headers);
  const countEnrollments = async (id, fecha) => {
    const { rows } = await pool.query(
      'SELECT COUNT(*)::int AS total FROM class_enrollments WHERE class_id = $1 AND fecha_sesion = $2::date',
      [id, fecha]
    );
    return rows[0].total;
  };
  const newClass = async (changes) => {
    const base = { dia_semana: 0, sala: 'Sala 5', hora_inicio: '08:00', hora_fin: '09:00', ...changes };
    let res = await createClass(tracker, trainer.user.id, base);
    if (res.status === 409) {
      for (const sala of ['Sala 5', 'Sala 4', 'Sala 3', 'Sala 2', 'Sala 1']) {
        for (let dia = 0; dia < 7; dia += 1) {
          for (let h = 7; h <= 20; h += 1) {
            res = await createClass(tracker, trainer.user.id, {
              ...base,
              sala,
              dia_semana: dia,
              hora_inicio: `${String(h).padStart(2, '0')}:00`,
              hora_fin: `${String(h + 1).padStart(2, '0')}:00`,
            });
            if (res.status !== 409) break;
          }
          if (res.status !== 409) break;
        }
        if (res.status !== 409) break;
      }
    }
    expect(res.status).toBe(201);
    return res.body.class;
  };

  beforeAll(async () => {
    manager = await getManagerAuth();
    trainer = await createStaff(tracker, { first_name: 'Hugo', last_name: 'Mendoza' });
    const cls = await newClass({ nombre_clase: 'Zumba Domingo', hora_inicio: '08:00', hora_fin: '09:00', cupo_maximo: 10 });
    classId = cls.id;
    nextDate = cls.proxima_fecha;
  });

  afterAll(async () => {
    await cleanup(tracker);
    await closeDb();
  });

  it('CP-01: Un cliente con membresía activa se inscribe en la próxima sesión', async () => {
    const client = await createClient(tracker);
    const res = await enroll(classId, client.headers);

    expect(res.status).toBe(201);
    expect(res.body.message).toMatch(/inscripción realizada/i);
    expect(res.body.fecha_sesion).toBe(nextDate);
    expect(res.body.class).toMatchObject({ id: classId, ya_inscrito: true, inscritos_actuales: 1 });
  });

  it('CP-02: Puede reservar una sesión futura concreta dentro de los 14 días (RN-12)', async () => {
    const client = await createClient(tracker);
    const fecha = addDays(nextDate, 7);
    const res = await enroll(classId, client.headers, { fecha_sesion: fecha });

    expect(res.status).toBe(201);
    expect(res.body.fecha_sesion).toBe(fecha);
    expect(await countEnrollments(classId, fecha)).toBe(1);
  });

  it('CP-03: No puede reservar dos veces la misma sesión', async () => {
    const client = await createClient(tracker);
    expect((await enroll(classId, client.headers)).status).toBe(201);

    const res = await enroll(classId, client.headers);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/ya estás inscrito/i);
  });

  it('CP-04: Sin membresía activa o con membresía vencida no puede reservar (RN-11)', async () => {
    const sinMembresia = await createTestClientUser();
    tracker.users.add(sinMembresia.user.id);
    const res = await enroll(classId, sinMembresia.headers);
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/membresía activa/i);

    const vencida = await createTestClientUser();
    tracker.users.add(vencida.user.id);
    const memId = newId('MEM');
    const planId = await ensurePlan(tracker, 'todas');
    tracker.memberships.add(memId);
    await pool.query(
      `INSERT INTO memberships (id, user_id, plan_id, status, start_date, end_date)
       VALUES ($1, $2, $3, 'ACTIVE',
               (now() AT TIME ZONE 'America/Lima')::date - INTERVAL '31 days',
               (now() AT TIME ZONE 'America/Lima')::date - INTERVAL '1 day')`,
      [memId, vencida.user.id, planId]
    );
    expect((await enroll(classId, vencida.headers)).status).toBe(403);
  });

  it('CP-05: El plan define a qué clases puede inscribirse (RN-11)', async () => {
    const especializada = await newClass({ nombre_clase: 'Crossfit Domingo', categoria: 'especializada', hora_inicio: '09:00', hora_fin: '10:00' });

    const ninguna = await createClient(tracker, 'ninguna');
    const r1 = await enroll(classId, ninguna.headers);
    expect(r1.status).toBe(403);
    expect(r1.body.error).toMatch(/no incluye acceso a clases/i);

    const basicas = await createClient(tracker, 'basicas');
    expect((await enroll(classId, basicas.headers)).status).toBe(201);
    const r2 = await enroll(especializada.id, basicas.headers);
    expect(r2.status).toBe(403);
    expect(r2.body.error).toMatch(/acceso completo a clases/i);

    const todas = await createClient(tracker, 'todas');
    expect((await enroll(especializada.id, todas.headers)).status).toBe(201);
  });

  it('CP-06: Con la clase llena se rechaza la reserva y el cupo no se excede (RN-10)', async () => {
    const cls = await newClass({ nombre_clase: 'Cupo Dos', hora_inicio: '10:00', hora_fin: '11:00', cupo_maximo: 2 });
    for (let i = 0; i < 2; i += 1) {
      const c = await createClient(tracker);
      expect((await enroll(cls.id, c.headers)).status).toBe(201);
    }

    const late = await createClient(tracker);
    const res = await enroll(cls.id, late.headers);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/cupo máximo/i);
    expect(await countEnrollments(cls.id, cls.proxima_fecha)).toBe(2);
  });

  it('CP-07: Reservas simultáneas por el último cupo no superan el cupo máximo (RN-10)', async () => {
    const cls = await newClass({ nombre_clase: 'Carrera de Cupos', hora_inicio: '11:00', hora_fin: '12:00', cupo_maximo: 2 });
    const clients = [];
    for (let i = 0; i < 10; i += 1) clients.push(await createClient(tracker));

    const results = await Promise.all(clients.map((c) => enroll(cls.id, c.headers)));
    const statuses = results.map((r) => r.status).sort();

    expect(statuses.filter((s) => s === 201)).toHaveLength(2);
    expect(statuses.filter((s) => s === 409)).toHaveLength(8);
    expect(await countEnrollments(cls.id, cls.proxima_fecha)).toBe(2);
  });

  it('CP-08: No se puede reservar una clase desactivada', async () => {
    const cls = await newClass({ nombre_clase: 'Pausada', hora_inicio: '12:00', hora_fin: '13:00' });
    const off = await api.put(`${CLASSES_URL}/${cls.id}`).set(manager.headers).send(classData(trainer.user.id, {
      nombre_clase: 'Pausada',
      dia_semana: cls.dia_semana,
      sala: cls.sala,
      hora_inicio: cls.hora_inicio.slice(0, 5),
      hora_fin: cls.hora_fin.slice(0, 5),
      estado: 'inactiva',
    }));
    expect(off.status).toBe(200);

    const client = await createClient(tracker);
    const res = await enroll(cls.id, client.headers);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/pausada o inactiva/i);
  });

  it('CP-09: La fecha de la sesión debe ser del día de la clase, no pasada y a 14 días como máximo (RN-12)', async () => {
    const client = await createClient(tracker);
    const fechas = [
      addDays(nextDate, 1), // otro día de la semana
      addDays(nextDate, -14), // sesión pasada
      addDays(nextDate, 21), // fuera de la ventana de 14 días
    ];
    for (const fecha_sesion of fechas) {
      const res = await enroll(classId, client.headers, { fecha_sesion });
      expect(res.status, fecha_sesion).toBe(400);
      expect(res.body.error).toMatch(/próximos 14 días/i);
    }
  });

  it('CP-10: Reservar una clase inexistente responde 404', async () => {
    const client = await createClient(tracker);
    expect((await enroll('CLS-no-existe', client.headers)).status).toBe(404);
  });

  it('CP-11: Cancelar la reserva libera el cupo para otro cliente', async () => {
    const cls = await newClass({ nombre_clase: 'Cupo Uno', hora_inicio: '13:00', hora_fin: '14:00', cupo_maximo: 1 });
    const a = await createClient(tracker);
    const b = await createClient(tracker);
    expect((await enroll(cls.id, a.headers)).status).toBe(201);
    expect((await enroll(cls.id, b.headers)).status).toBe(409);

    const res = await cancel(cls.id, a.headers);
    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/reserva cancelada/i);
    expect(res.body.class).toMatchObject({ ya_inscrito: false, inscritos_actuales: 0 });

    expect((await enroll(cls.id, b.headers)).status).toBe(201);
  });

  it('CP-12: Cancelar una sesión concreta no afecta otras reservas del cliente', async () => {
    const client = await createClient(tracker);
    const siguiente = addDays(nextDate, 7);
    expect((await enroll(classId, client.headers)).status).toBe(201);
    expect((await enroll(classId, client.headers, { fecha_sesion: siguiente })).status).toBe(201);

    expect((await cancel(classId, client.headers, siguiente)).status).toBe(200);

    const { rows } = await pool.query(
      'SELECT fecha_sesion::text FROM class_enrollments WHERE class_id = $1 AND client_id = $2',
      [classId, client.user.id]
    );
    expect(rows.map((r) => r.fecha_sesion)).toEqual([nextDate]);
  });

  it('CP-13: Cancelar sin tener reserva se rechaza', async () => {
    const client = await createClient(tracker);
    const res = await cancel(classId, client.headers);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/no estás inscrito/i);

    expect((await cancel('CLS-no-existe', client.headers)).status).toBe(404);
  });

  it('CP-14: Solo un cliente con sesión puede reservar o cancelar', async () => {
    expect((await api.post(`${CLASSES_URL}/${classId}/enroll`)).status).toBe(401);
    expect((await api.delete(`${CLASSES_URL}/${classId}/enroll`)).status).toBe(401);

    const receptionist = await createStaff(tracker, { role: 'RECEPTIONIST' });
    for (const actor of [manager, trainer, receptionist]) {
      expect((await enroll(classId, actor.headers)).status).toBe(403);
      expect((await cancel(classId, actor.headers)).status).toBe(403);
    }
  });

  it('CP-15: fecha_sesion con formato inválido responde 400 y no 500', async () => {
    const client = await createClient(tracker);
    for (const badDate of ['abc', '2026-02-30']) {
      const res = await enroll(classId, client.headers, { fecha_sesion: badDate });
      expect(res.status, badDate).toBe(400);
      expect(res.body.error).toMatch(/fecha_sesion/i);
    }
  });
});
