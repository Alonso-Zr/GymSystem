import { pool } from './index.js';

// Fecha local en Lima (UTC-5) para evitar desfases a partir de las 7:00 PM
const TODAY_LIMA = `(now() AT TIME ZONE 'America/Lima')::date`;

const ATTENDANCE_COLUMNS = `
  a.id, a.user_id, a.membership_id, a.entry_method, a.registered_by, a.created_at,
  a.exited_at, a.exit_method, a.exit_registered_by,
  u.first_name, u.last_name, u.tipo_documento, u.numero_documento,
  p.name AS plan_name,
  rb.first_name AS registered_by_name
`;

const BASE_QUERY = `
  SELECT ${ATTENDANCE_COLUMNS}
  FROM attendances a
  JOIN users u ON u.id = a.user_id
  LEFT JOIN memberships m ON m.id = a.membership_id
  LEFT JOIN plans p ON p.id = m.plan_id
  LEFT JOIN users rb ON rb.id = a.registered_by
`;

export const insertAttendance = async ({ id, userId, membershipId, registeredBy, entryMethod = 'qr' }) => {
  await pool.query(
    `INSERT INTO attendances (id, user_id, membership_id, registered_by, entry_method)
     VALUES ($1, $2, $3, $4, $5)`,
    [id, userId, membershipId ?? null, registeredBy ?? null, entryMethod]
  );
  return findAttendanceById(id);
};

export const findAttendanceById = async (id) => {
  const { rows } = await pool.query(`${BASE_QUERY} WHERE a.id = $1`, [id]);
  return rows[0] ?? null;
};

// Comprobar si el usuario ya registró ingreso hoy (en zona horaria de Lima)
export const getTodayAttendanceByUser = async (userId) => {
  const { rows } = await pool.query(
    `${BASE_QUERY}
     WHERE a.user_id = $1 AND (a.created_at AT TIME ZONE 'America/Lima')::date = ${TODAY_LIMA}
     ORDER BY a.created_at DESC
     LIMIT 1`,
    [userId]
  );
  return rows[0] ?? null;
};

// Obtener la última entrada de hoy que aún no tiene salida registrada
export const getLatestOpenTodayAttendanceByUser = async (userId) => {
  const { rows } = await pool.query(
    `${BASE_QUERY}
     WHERE a.user_id = $1
       AND (a.created_at AT TIME ZONE 'America/Lima')::date = ${TODAY_LIMA}
       AND a.exited_at IS NULL
     ORDER BY a.created_at DESC
     LIMIT 1`,
    [userId]
  );
  return rows[0] ?? null;
};

// Registrar salida sobre una entrada abierta específica
export const registerExitOnAttendance = async ({ attendanceId, exitRegisteredBy, exitMethod = 'facial' }) => {
  const { rows } = await pool.query(
    `UPDATE attendances
     SET exited_at = NOW(),
         exit_method = $2,
         exit_registered_by = $3
     WHERE id = $1
       AND exited_at IS NULL
     RETURNING id`,
    [attendanceId, exitMethod, exitRegisteredBy ?? null]
  );
  if (!rows[0]) return null;
  return findAttendanceById(rows[0].id);
};

// Historial de asistencias de un cliente
export const listAttendancesByUser = async (userId, { limit = 50, offset = 0 } = {}) => {
  const { rows } = await pool.query(
    `${BASE_QUERY}
     WHERE a.user_id = $1
     ORDER BY a.created_at DESC, a.id DESC
     LIMIT $2 OFFSET $3`,
    [userId, limit, offset]
  );
  return rows;
};

export const getAttendanceHistorySummary = async (userId) => {
  const { rows: [summary] } = await pool.query(
    `WITH lima_month AS (
       SELECT date_trunc('month', now() AT TIME ZONE 'America/Lima') AS starts_at
     )
     SELECT COUNT(*)::int AS "totalVisits",
            COUNT(*) FILTER (
              WHERE a.created_at >= (lima_month.starts_at AT TIME ZONE 'America/Lima')
                AND a.created_at < ((lima_month.starts_at + INTERVAL '1 month') AT TIME ZONE 'America/Lima')
            )::int AS "visitsThisMonth",
            MAX(a.created_at) AS "lastVisitAt"
     FROM attendances a
     CROSS JOIN lima_month
     WHERE a.user_id = $1`,
    [userId]
  );
  return summary;
};

// Cierra automáticamente asistencias abiertas de días pasados o de hoy si ya pasó la hora de cierre
export const closeExpiredAttendances = async () => {
  const { rowCount } = await pool.query(`
    WITH cfg AS (
      SELECT COALESCE(
        (SELECT closing_time FROM gym_settings WHERE id = 'default' LIMIT 1),
        '22:00:00'::time
      ) AS close_time
    )
    UPDATE attendances a
    SET
      exited_at = GREATEST(
        a.created_at,
        ((a.created_at AT TIME ZONE 'America/Lima')::date + cfg.close_time) AT TIME ZONE 'America/Lima'
      ),
      exit_method = 'auto_cierre'
    FROM cfg
    WHERE a.exited_at IS NULL
      AND (
        (a.created_at AT TIME ZONE 'America/Lima')::date < ${TODAY_LIMA}
        OR (
          (a.created_at AT TIME ZONE 'America/Lima')::date = ${TODAY_LIMA}
          AND (a.created_at AT TIME ZONE 'America/Lima')::time < cfg.close_time
          AND (now() AT TIME ZONE 'America/Lima')::time >= cfg.close_time
        )
      )
  `);
  return rowCount;
};

// Cierra manualmente todas las asistencias abiertas (fin de jornada adelantado por el gerente)
export const closeAllOpenAttendancesNow = async ({ closedBy = null } = {}) => {
  const { rowCount } = await pool.query(
    `UPDATE attendances
     SET exited_at = NOW(),
         exit_method = 'cierre_manual',
         exit_registered_by = $1
     WHERE exited_at IS NULL`,
    [closedBy]
  );
  return rowCount;
};

// Métricas de afluencia del día de hoy
export const getTodayAttendanceStats = async () => {
  await closeExpiredAttendances();
  const { rows } = await pool.query(`
    SELECT
      COUNT(*)::int AS total_visits,
      COUNT(DISTINCT a.user_id)::int AS unique_clients
    FROM attendances a
    WHERE (a.created_at AT TIME ZONE 'America/Lima')::date = ${TODAY_LIMA}
  `);
  return rows[0] ?? { total_visits: 0, unique_clients: 0 };
};