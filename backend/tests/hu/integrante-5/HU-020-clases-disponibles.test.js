import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, closeDb, createTestClientUser, getManagerAuth } from '../../helpers.js';
import {
  CLASSES_URL, classData, cleanup, createClass, createClient, createStaff, newTracker,
} from './fixtures.js';

const FRONTEND_SRC = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../../frontend/src');
const readFrontend = (relativePath) => readFileSync(resolve(FRONTEND_SRC, relativePath), 'utf8');

// Orden de la cartelera: lunes (1) a domingo (0 → 7) y, dentro del día, por hora de inicio.
const sortKey = (c) => `${c.dia_semana === 0 ? 7 : c.dia_semana}-${c.hora_inicio}`;

// HU-020 - Como cliente quiero ver la cartelera de clases con sus horarios, entrenadores y
// cupos disponibles para elegir en cuál participar.
// Franja usada por este archivo: domingos (dia_semana 0), Sala 4, de 12:00 a 15:00.
describe('HU-020 - Consultar clases disponibles', () => {
  const tracker = newTracker();
  let manager;
  let trainer;
  let viewer;
  let classId;
  let fullClassId;

  const findIn = async (headers, id) => {
    const res = await api.get(CLASSES_URL).set(headers);
    expect(res.status).toBe(200);
    return res.body.classes.find((c) => c.id === id);
  };

  beforeAll(async () => {
    manager = await getManagerAuth();
    trainer = await createStaff(tracker, { first_name: 'Paola', last_name: 'Ramos' });
    viewer = await createClient(tracker);

    const res = await createClass(tracker, trainer.user.id, {
      nombre_clase: 'Pilates Domingo', dia_semana: 0, sala: 'Sala 4', hora_inicio: '12:00', hora_fin: '13:00', cupo_maximo: 5,
    });
    expect(res.status).toBe(201);
    classId = res.body.class.id;

    const full = await createClass(tracker, trainer.user.id, {
      nombre_clase: 'Cupo Único', dia_semana: 0, sala: 'Sala 4', hora_inicio: '13:00', hora_fin: '14:00', cupo_maximo: 1,
    });
    expect(full.status).toBe(201);
    fullClassId = full.body.class.id;
  });

  afterAll(async () => {
    await cleanup(tracker);
    await closeDb();
  });

  it('CP-01: El cliente ve cada clase con disciplina, horario, entrenador, sala y cupos', async () => {
    const cls = await findIn(viewer.headers, classId);

    expect(cls).toMatchObject({
      nombre_clase: 'Pilates Domingo',
      categoria: 'basica',
      dia_semana: 0,
      hora_inicio: '12:00:00',
      hora_fin: '13:00:00',
      sala: 'Sala 4',
      entrenador_nombre: 'Paola',
      entrenador_apellido: 'Ramos',
      cupo_maximo: 5,
      inscritos_actuales: 0,
      estado: 'activa',
      ya_inscrito: false,
    });
    expect(cls.proxima_fecha).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('CP-02: La próxima fecha coincide con el día de la clase y está dentro de los próximos 7 días', async () => {
    const res = await api.get(CLASSES_URL).set(viewer.headers);
    const today = new Date(`${new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' })}T12:00:00Z`);

    for (const cls of res.body.classes) {
      const next = new Date(`${cls.proxima_fecha}T12:00:00Z`);
      const diffDays = Math.round((next - today) / 86_400_000);
      expect(next.getUTCDay(), cls.id).toBe(cls.dia_semana);
      expect(diffDays, cls.id).toBeGreaterThanOrEqual(0);
      expect(diffDays, cls.id).toBeLessThanOrEqual(7);
    }
  });

  it('CP-03: Los cupos ocupados se actualizan con cada reserva y solo el inscrito la ve como suya', async () => {
    const a = await createClient(tracker);
    const b = await createClient(tracker);
    expect((await api.post(`${CLASSES_URL}/${classId}/enroll`).set(a.headers).send({})).status).toBe(201);
    expect((await api.post(`${CLASSES_URL}/${classId}/enroll`).set(b.headers).send({})).status).toBe(201);

    const forA = await findIn(a.headers, classId);
    expect(forA.inscritos_actuales).toBe(2);
    expect(forA.cupo_maximo - forA.inscritos_actuales).toBe(3); // cupos disponibles
    expect(forA.ya_inscrito).toBe(true);

    const forViewer = await findIn(viewer.headers, classId);
    expect(forViewer.inscritos_actuales).toBe(2);
    expect(forViewer.ya_inscrito).toBe(false);
  });

  it('CP-04: Una clase sin cupos se muestra llena', async () => {
    const a = await createClient(tracker);
    expect((await api.post(`${CLASSES_URL}/${fullClassId}/enroll`).set(a.headers).send({})).status).toBe(201);

    const cls = await findIn(viewer.headers, fullClassId);
    expect(cls.inscritos_actuales).toBe(cls.cupo_maximo);

    // En la pantalla, una clase llena muestra el botón deshabilitado con el texto «Llena»
    const page = readFrontend('pages/dashboard/Clases.jsx');
    expect(page).toMatch(/const isFull = inscritos >= cupo/);
    expect(page).toMatch(/isFull\s*\n?\s*\?\s*'Llena'/);
  });

  it('CP-05: La cartelera está ordenada de lunes a domingo y por hora de inicio', async () => {
    const res = await api.get(CLASSES_URL).set(viewer.headers);
    const keys = res.body.classes.map(sortKey);
    expect(keys).toEqual([...keys].sort());
  });

  it('CP-06: Un cliente sin membresía también puede consultar la cartelera', async () => {
    const sinMembresia = await createTestClientUser();
    tracker.users.add(sinMembresia.user.id);

    const cls = await findIn(sinMembresia.headers, classId);
    expect(cls).toBeDefined();
  });

  it('CP-07: Sin sesión no hay acceso y la recepción no consulta la cartelera', async () => {
    expect((await api.get(CLASSES_URL)).status).toBe(401);

    const receptionist = await createStaff(tracker, { role: 'RECEPTIONIST' });
    expect((await api.get(CLASSES_URL).set(receptionist.headers)).status).toBe(403);
  });

  it('CP-08: Una clase desactivada llega marcada como inactiva y la pantalla del cliente la oculta', async () => {
    const emptyClassRes = await createClass(tracker, trainer.user.id, {
      nombre_clase: 'Pilates Pausable', dia_semana: 0, sala: 'Sala 4', hora_inicio: '14:00', hora_fin: '15:00', cupo_maximo: 5,
    });
    expect(emptyClassRes.status).toBe(201);
    const emptyClassId = emptyClassRes.body.class.id;

    const off = await api.put(`${CLASSES_URL}/${emptyClassId}`).set(manager.headers).send(classData(trainer.user.id, {
      nombre_clase: 'Pilates Pausable', dia_semana: 0, sala: 'Sala 4', hora_inicio: '14:00', hora_fin: '15:00', cupo_maximo: 5, estado: 'inactiva',
    }));
    expect(off.status).toBe(200);

    const cls = await findIn(viewer.headers, emptyClassId);
    expect(cls.estado).toBe('inactiva');

    const page = readFrontend('pages/dashboard/Clases.jsx');
    expect(page).toMatch(/if \(isClient\) \{\s*if \(cls\.estado !== 'activa'\) return false;/);
  });

  it('CP-09: La cartelera no expone datos de otros clientes inscritos', async () => {
    const res = await api.get(CLASSES_URL).set(viewer.headers);
    const cls = res.body.classes.find((c) => c.id === fullClassId);

    expect(cls).not.toHaveProperty('enrollments');
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/numero_documento|"email"/);
  });

  it('CP-10: El cliente puede filtrar «Mis Reservas» en la pantalla', () => {
    const page = readFrontend('pages/dashboard/Clases.jsx');
    expect(page).toContain('Mis Reservas');
    expect(page).toMatch(/clientFilter === 'my_reservations' && !cls\.ya_inscrito/);
  });
});
