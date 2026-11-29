CREATE SEQUENCE IF NOT EXISTS complaints_code_seq START 1;

CREATE TABLE IF NOT EXISTS complaints (
  id text PRIMARY KEY,
  code text UNIQUE NOT NULL,
  name text NOT NULL,
  dni text NOT NULL,
  email text NOT NULL,
  phone text,
  address text,
  type text NOT NULL CHECK (type IN ('RECLAMO', 'QUEJA')),
  amount numeric(12, 2),
  description text,
  detail text NOT NULL,
  status text NOT NULL DEFAULT 'PENDIENTE' CHECK (status IN ('PENDIENTE', 'RESPONDIDO')),
  due_date timestamptz NOT NULL,
  manager_response text,
  responded_by text REFERENCES users(id) ON DELETE SET NULL,
  responded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT NOW()
);