import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, closeDb, getManagerAuth } from '../../helpers.js';
import {
  CLASSES_URL, addDays, cleanup, createClass, createClient, createStaff, newTracker,
} from './fixtures.js';

const FRONTEND_SRC = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../../frontend/src');
const readFrontend = (relativePath) => readFileSync(resolve(FRONTEND_SRC, relativePath), 'utf8');

// HU-023 - Como entrenador quiero visualizar mi cronograma de clases asignadas y la lista de
// clientes inscritos para preparar mis sesiones.
// Franja usada por este archivo: sábados (dia_semana 6), Sala 3, de 18:00 a 21:00.
describe('HU-023 - Consultar clases asignadas e inscritos', () => {
  const tracker = newTracker();
  let manager;
  let trainer;
  let otherTrainer;
  let ownClassId;
  let secondClassId;
  let emptyClassId;
  let otherClassId;
  let nextDate;
  let alumnoA;
  let alumnoB;

  const enrollments = (id, headers, fecha) =>
    api.get(`${CLASSES_URL}/${id}/enrollments${fecha ? `?fecha_sesion=${fecha}` : ''}`).set(headers);

  beforeAll(async () => {
    manager = await getManagerAuth();
    trainer = await createStaff(tracker, { first_name: 'Andrea', last_name: 'Flores' });
    otherTrainer = await createStaff(tracker, { first_name: 'Bruno', last_name: 'Castro' });

    const base = { dia_semana: 6, sala: 'Sala 3' };
    const own = await createClass(tracker, trainer.user.id, { ...base, nombre_clase: 'Body Pump', hora_inicio: '18:00', hora_fin: '19:00' });
    const second = await createClass(tracker, trainer.user.id, { ...base, nombre_clase: 'Stretching', hora_inicio: '19:00', hora_fin: '20:00' });
    const empty = await createClass(tracker, trainer.user.id, { ...base, dia_semana: 0, nombre_clase: 'Sin Alumnos', hora_inicio: '18:00', hora_fin: '19:00' });
    const other = await createClass(tracker, otherTrainer.user.id, { ...base, nombre_clase: 'Clase Ajena', hora_inicio: '20:00', hora_fin: '21:00' });
    for (const r of [own, second, empty, other]) expect(r.status).toBe(201);

    ownClassId = own.body.class.id;
    secondClassId = second.body.class.id;
    emptyClassId = empty.body.class.id;
    otherClassId = other.body.class.id;
    nextDate = own.body.class.proxima_fecha;

    alumnoA = await createClient(tracker);
    alumnoB = await createClient(tracker);
    expect((await api.post(`${CLASSES_URL}/${ownClassId}/enroll`).set(alumnoA.headers).send({})).status).toBe(201);
    expect((await api.post(`${CLASSES_URL}/${ownClassId}/enroll`).set(alumnoB.headers).send({})).status).toBe(201);
  });

  afterAll(async () => {
    await cleanup(tracker);
    await closeDb();
  });

  it('CP-01: El entrenador obtiene su cronograma con día, horario, sala, cupo e inscritos', async () => {
    const res = await api.get(CLASSES_URL).set(trainer.headers);
    expect(res.status).toBe(200);

    const mine = res.body.classes.filter((c) => c.entrenador_id === trainer.user.id);
    expect(mine.map((c) => c.id).sort()).toEqual([ownClassId, secondClassId, emptyClassId].sort());

    const own = mine.find((c) => c.id === ownClassId);
    expect(own).toMatchObject({
      nombre_clase: 'Body Pump',
      dia_semana: 6,
      hora_inicio: '18:00:00',
      hora_fin: '19:00:00',
      sala: 'Sala 3',
      cupo_maximo: 10,
      inscritos_actuales: 2,
      proxima_fecha: nextDate,
    });
  });

  it('CP-02: La pantalla filtra «Mis Clases Asignadas» por el entrenador de la sesión', () => {
    const page = readFrontend('pages/dashboard/Clases.jsx');
    expect(page).toContain('Mis Clases Asignadas');
    expect(page).toMatch(/isTrainer && trainerFilter === 'my_classes'[\s\S]{0,80}cls\.entrenador_id !== user\?\.id/);
  });

  it('CP-03: Ve la lista de inscritos de su clase en orden de inscripción', async () => {
    const res = await enrollments(ownClassId, trainer.headers);

    expect(res.status).toBe(200);
    expect(res.body.class.id).toBe(ownClassId);
    expect(res.body.proxima_fecha).toBe(nextDate);
    expect(res.body.enrollments.map((e) => e.client_id)).toEqual([alumnoA.user.id, alumnoB.user.id]);
    expect(res.body.enrollments[0]).toMatchObject({
      first_name: 'Test',
      last_name: 'Client',
      fecha_sesion: nextDate,
    });
  });

  it('CP-04: Puede consultar los inscritos de una sesión futura concreta', async () => {
    const siguiente = addDays(nextDate, 7);
    expect((await api.post(`${CLASSES_URL}/${ownClassId}/enroll`).set(alumnoA.headers).send({ fecha_sesion: siguiente })).status).toBe(201);

    const res = await enrollments(ownClassId, trainer.headers, siguiente);
    expect(res.status).toBe(200);
    expect(res.body.proxima_fecha).toBe(siguiente);
    expect(res.body.enrollments.map((e) => e.client_id)).toEqual([alumnoA.user.id]);
  });

  it('CP-05: Una clase sin inscritos devuelve una lista vacía', async () => {
    const res = await enrollments(emptyClassId, trainer.headers);
    expect(res.status).toBe(200);
    expect(res.body.enrollments).toEqual([]);
  });

  it('CP-06: Un cliente que cancela deja de aparecer en la lista', async () => {
    expect((await api.delete(`${CLASSES_URL}/${ownClassId}/enroll`).set(alumnoB.headers)).status).toBe(200);

    const res = await enrollments(ownClassId, trainer.headers);
    expect(res.body.enrollments.map((e) => e.client_id)).toEqual([alumnoA.user.id]);
  });

  it('CP-07: No puede ver los inscritos de una clase de otro entrenador', async () => {
    const res = await enrollments(otherClassId, trainer.headers);
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/no tienes permiso/i);
  });

  it('CP-08: El gerente puede ver los inscritos de cualquier clase', async () => {
    expect((await enrollments(ownClassId, manager.headers)).status).toBe(200);
    expect((await enrollments(otherClassId, manager.headers)).status).toBe(200);
  });

  it('CP-09: Clientes, recepción y visitantes no acceden a la lista de inscritos', async () => {
    const receptionist = await createStaff(tracker, { role: 'RECEPTIONIST' });
    expect((await enrollments(ownClassId, alumnoA.headers)).status).toBe(403);
    expect((await enrollments(ownClassId, receptionist.headers)).status).toBe(403);
    expect((await api.get(`${CLASSES_URL}/${ownClassId}/enrollments`)).status).toBe(401);
  });

  it('CP-10: Consultar una clase inexistente responde 404', async () => {
    expect((await enrollments('CLS-no-existe', trainer.headers)).status).toBe(404);
  });

  it('CP-11: La pantalla solo ofrece «Ver participantes» en las clases asignadas al entrenador', () => {
    const page = readFrontend('pages/dashboard/Clases.jsx');
    expect(page).toMatch(/const isMyAssignedClass = isTrainer && cls\.entrenador_id === user\?\.id/);
    expect(page).toMatch(/isMyAssignedClass \? \([\s\S]*?Ver participantes[\s\S]*?Solo lectura/);
  });

  // Defecto encontrado: se registra en "Casos de prueba no implementados" hasta que se corrija.
  it.todo('CP-12 (pendiente): ?fecha_sesion con formato inválido debería responder 400; hoy responde 500');
});
