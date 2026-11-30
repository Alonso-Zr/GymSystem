// Utilidades compartidas por las pruebas de clases grupales del integrante 5.
// No es un archivo de pruebas (no termina en .test.js), Vitest no lo ejecuta solo.
import { randomInt, randomUUID } from 'node:crypto';
import { pool } from '../../../src/db/index.js';
import { newId } from '../../../src/lib/id.js';
import { api, createTestClientUser, deleteTestUser, getManagerAuth } from '../../helpers.js';

export const CLASSES_URL = '/api/classes';

const bearer = (token) => ({ Authorization: `Bearer ${token}` });

// Crea un usuario de personal (TRAINER o RECEPTIONIST) con el gerente e inicia su sesión.
export const createStaff = async (tracker, { role = 'TRAINER', first_name = 'Rosa', last_name = 'Entrenadora' } = {}) => {
  const manager = await getManagerAuth();
  const data = {
    email: `hu-int5-${role.toLowerCase()}-${randomUUID()}@gymtest.com`,
    password: 'TestGym123!',
    first_name,
    last_name,
    role,
    tipo_documento: 'dni',
    numero_documento: String(randomInt(10000000, 100000000)),
    phone: '900000005',
    date_of_birth: '1994-03-10',
    ...(role === 'TRAINER' ? { specialty: 'Clases grupales' } : {}),
  };
  const res = await api.post('/api/users').set(manager.headers).send(data);
  if (res.status !== 201) {
    throw new Error(`No se pudo crear ${role}: ${res.status} ${JSON.stringify(res.body)}`);
  }
  tracker.users.add(res.body.user.id);
  const login = await api.post('/api/auth/login').send({ email: data.email, password: data.password });
  return { user: res.body.user, headers: bearer(login.body.access_token) };
};

// Crea un cliente y, si se indica, le asigna una membresía activa con el nivel de clases pedido.
export const createClient = async (tracker, nivelClases = 'todas') => {
  const client = await createTestClientUser();
  tracker.users.add(client.user.id);
  if (nivelClases) await giveMembership(tracker, client.user.id, nivelClases);
  return client;
};

export const giveMembership = async (tracker, userId, nivelClases = 'todas') => {
  const id = newId('MEM');
  await pool.query(
    `INSERT INTO memberships (id, user_id, plan_id, status, start_date, end_date)
     VALUES ($1, $2, (SELECT id FROM plans WHERE nivel_clases = $3 AND is_active = true LIMIT 1),
             'ACTIVE', CURRENT_DATE, CURRENT_DATE + INTERVAL '30 days')`,
    [id, userId, nivelClases]
  );
  tracker.memberships.add(id);
  return id;
};

// Datos completos de una clase. PUT/PATCH exigen el cuerpo completo, por eso se reutiliza.
export const classData = (trainerId, changes = {}) => ({
  nombre_clase: 'Funcional HU',
  descripcion: 'Clase de prueba del integrante 5',
  entrenador_id: trainerId,
  sala: 'Sala 4',
  dia_semana: 6,
  hora_inicio: '07:00',
  hora_fin: '08:00',
  cupo_maximo: 10,
  ...changes,
});

export const createClass = async (tracker, trainerId, changes = {}) => {
  const manager = await getManagerAuth();
  const res = await api.post(CLASSES_URL).set(manager.headers).send(classData(trainerId, changes));
  if (res.body.class?.id) tracker.classes.add(res.body.class.id);
  return res;
};

// Suma días a una fecha YYYY-MM-DD sin depender de la zona horaria del equipo.
export const addDays = (isoDate, days) => {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export const newTracker = () => ({ users: new Set(), classes: new Set(), memberships: new Set() });

export const cleanup = async (tracker) => {
  for (const id of tracker.classes) {
    await pool.query('DELETE FROM class_enrollments WHERE class_id = $1', [id]);
    await pool.query('DELETE FROM classes WHERE id = $1', [id]);
  }
  for (const id of tracker.memberships) {
    await pool.query('DELETE FROM memberships WHERE id = $1', [id]);
  }
  for (const id of tracker.users) await deleteTestUser(id);
};
