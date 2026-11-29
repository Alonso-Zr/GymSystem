import { pool } from './index.js';
import { newId } from '../lib/id.js';

/**
 * Suma días hábiles (lunes a viernes) a partir de una fecha dada.
 */
export const addBusinessDays = (startDate, businessDays) => {
  const date = new Date(startDate);
  let remaining = businessDays;
  while (remaining > 0) {
    date.setDate(date.getDate() + 1);
    const day = date.getDay();
    if (day !== 0 && day !== 6) {
      remaining -= 1;
    }
  }
  return date;
};

export const createComplaint = async ({
  name,
  dni,
  email,
  phone = null,
  address = null,
  type,
  amount = null,
  description = null,
  detail,
}) => {
  const id = newId('CMP');
  const dueDate = addBusinessDays(new Date(), 15);

  const { rows } = await pool.query(
    `INSERT INTO complaints (
      id, code, name, dni, email, phone, address, type, amount, description, detail, due_date
    )
    VALUES (
      $1,
      'REC-' || LPAD(nextval('complaints_code_seq')::text, 5, '0'),
      $2, $3, $4, $5, $6, $7, $8, $9, $10, $11
    )
    RETURNING *`,
    [
      id,
      name.trim(),
      dni.trim(),
      email.trim().toLowerCase(),
      phone ? phone.trim() : null,
      address ? address.trim() : null,
      type,
      amount !== null && amount !== undefined && amount !== '' ? Number(amount) : null,
      description ? description.trim() : null,
      detail.trim(),
      dueDate.toISOString(),
    ]
  );

  return rows[0];
};

export const listComplaints = async ({ status, type } = {}) => {
  const conditions = [];
  const values = [];

  if (status) {
    values.push(status);
    conditions.push(`c.status = $${values.length}`);
  }
  if (type) {
    values.push(type);
    conditions.push(`c.type = $${values.length}`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const { rows } = await pool.query(
    `SELECT c.*,
            CONCAT(u.first_name, ' ', u.last_name) AS responded_by_name
     FROM complaints c
     LEFT JOIN users u ON u.id = c.responded_by
     ${whereClause}
     ORDER BY c.created_at DESC`,
    values
  );

  return rows;
};

export const getComplaintById = async (id) => {
  const { rows } = await pool.query(
    `SELECT c.*,
            CONCAT(u.first_name, ' ', u.last_name) AS responded_by_name
     FROM complaints c
     LEFT JOIN users u ON u.id = c.responded_by
     WHERE c.id = $1`,
    [id]
  );
  return rows[0] || null;
};

export const respondComplaint = async ({ id, managerResponse, respondedBy }) => {
  const { rows } = await pool.query(
    `UPDATE complaints
     SET manager_response = $2,
         responded_by = $3,
         responded_at = NOW(),
         status = 'RESPONDIDO'
     WHERE id = $1
     RETURNING *`,
    [id, managerResponse.trim(), respondedBy]
  );
  return rows[0] || null;
};
