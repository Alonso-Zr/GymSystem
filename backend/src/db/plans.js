import { pool } from './index.js';

// pg returns NUMERIC as a string, so price is cast to a float
const COLUMNS = `id, name, description, price::float8 AS price,
                 duration_days, nivel_clases, is_active, created_at, updated_at`;

const UPDATABLE = ['name', 'description', 'price', 'duration_days', 'nivel_clases', 'is_active'];

export const listPlans = async ({ onlyActive, includeEnrollmentCount = false }) => {
  const extraCol = includeEnrollmentCount
    ? `, (SELECT COUNT(*)::int FROM memberships m WHERE m.plan_id = plans.id AND m.status = 'ACTIVE') AS active_enrollments_count`
    : '';
  const { rows } = await pool.query(
    `SELECT ${COLUMNS}${extraCol} FROM plans
     ${onlyActive ? 'WHERE is_active = true' : ''}
     ORDER BY price ASC`
  );
  return rows;
};

export const countActiveMembershipsByPlan = async (planId) => {
  const { rows } = await pool.query(
    `SELECT COUNT(*)::int AS total FROM memberships WHERE plan_id = $1 AND status = 'ACTIVE'`,
    [planId]
  );
  return rows[0]?.total || 0;
};

export const findPlanById = async (id) => {
  const { rows } = await pool.query(`SELECT ${COLUMNS} FROM plans WHERE id = $1`, [id]);
  return rows[0] ?? null;
};

export const findPlanByNameInsensitive = async (name, excludeId = null) => {
  const params = [String(name).trim()];
  let sql = `SELECT ${COLUMNS} FROM plans WHERE LOWER(TRIM(name)) = LOWER($1)`;
  if (excludeId) {
    params.push(excludeId);
    sql += ' AND id <> $2';
  }
  sql += ' LIMIT 1';
  const { rows } = await pool.query(sql, params);
  return rows[0] ?? null;
};

export const insertPlan = async ({ id, name, description, price, duration_days, nivel_clases, is_active }) => {
  const { rows } = await pool.query(
    `INSERT INTO plans (id, name, description, price, duration_days, nivel_clases, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING ${COLUMNS}`,
    [id, name, description ?? null, price, duration_days, nivel_clases ?? 'ninguna', is_active ?? true]
  );
  return rows[0];
};

export const updatePlan = async (id, fields) => {
  // Column names come from the whitelist, never from user input
  const keys = Object.keys(fields).filter((k) => UPDATABLE.includes(k));
  const sets = keys.map((k, i) => `${k} = $${i + 1}`);
  const values = keys.map((k) => fields[k]);

  const { rows } = await pool.query(
    `UPDATE plans SET ${sets.join(', ')}, updated_at = now()
     WHERE id = $${keys.length + 1}
     RETURNING ${COLUMNS}`,
    [...values, id]
  );
  return rows[0] ?? null;
};

export const deletePlan = async (id) => {
  const { rowCount } = await pool.query('DELETE FROM plans WHERE id = $1', [id]);
  return rowCount > 0;
};