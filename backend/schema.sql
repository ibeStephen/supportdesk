-- SupportDesk database schema for PostgreSQL.
--
-- Setup:
--   createdb supportdesk
--   psql supportdesk -f schema.sql
--
-- Demo password hashes below are placeholders on purpose. They will not
-- let anyone log in. Generate a real bcrypt hash for each demo user and
-- replace the placeholder value, for example with Node:
--   node -e "console.log(require('bcryptjs').hashSync('your-password', 10))"
-- Run that from the backend folder after npm install, then update the row:
--   UPDATE users SET password_hash = 'paste-hash-here' WHERE email = '...';

BEGIN;

CREATE TABLE IF NOT EXISTS departments (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  location TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'agent', 'requester')),
  department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS assets (
  id SERIAL PRIMARY KEY,
  asset_tag TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  serial_number TEXT,
  status TEXT NOT NULL DEFAULT 'in_store'
    CHECK (status IN ('in_use', 'in_store', 'under_repair', 'retired')),
  location TEXT,
  assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,
  department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
  purchase_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tickets (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'hardware'
    CHECK (category IN ('hardware', 'network', 'software', 'email', 'telephony', 'security', 'facilities')),
  priority TEXT NOT NULL DEFAULT 'medium'
    CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'in_progress', 'on_hold', 'resolved', 'closed')),
  requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
  asset_id INTEGER REFERENCES assets(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS ticket_comments (
  id SERIAL PRIMARY KEY,
  ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  body TEXT NOT NULL,
  is_internal BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS kb_articles (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'software',
  body TEXT NOT NULL,
  author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS activity_log (
  id SERIAL PRIMARY KEY,
  ticket_id INTEGER REFERENCES tickets(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS notifications (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ticket_id INTEGER REFERENCES tickets(id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status);
CREATE INDEX IF NOT EXISTS idx_tickets_priority ON tickets(priority);
CREATE INDEX IF NOT EXISTS idx_tickets_category ON tickets(category);
CREATE INDEX IF NOT EXISTS idx_tickets_requester ON tickets(requester_id);
CREATE INDEX IF NOT EXISTS idx_tickets_assignee ON tickets(assignee_id);
CREATE INDEX IF NOT EXISTS idx_tickets_created_at ON tickets(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_comments_ticket ON ticket_comments(ticket_id);
CREATE INDEX IF NOT EXISTS idx_activity_ticket ON activity_log(ticket_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read);
CREATE INDEX IF NOT EXISTS idx_assets_status ON assets(status);
CREATE INDEX IF NOT EXISTS idx_kb_category ON kb_articles(category);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);

-- Seed data: Savanna Logistics, the same fictional company used by the
-- frontend demo, with offices in Thika and Nairobi. All people are fictional.

INSERT INTO departments (name, location) VALUES
  ('IT', 'Head Office, Thika'),
  ('Finance', 'Head Office, Thika'),
  ('HR', 'Head Office, Thika'),
  ('Operations', 'Nairobi Depot'),
  ('Sales', 'Nairobi Office'),
  ('Warehouse', 'Thika Warehouse')
ON CONFLICT (name) DO NOTHING;

-- Placeholder hashes: replace before first login. See the note at the top.
INSERT INTO users (name, email, password_hash, role, department_id) VALUES
  ('Wanjiru Kamau', 'wanjiru@supportdesk.local',
   'PLACEHOLDER_BCRYPT_HASH_REPLACE_ME', 'admin',
   (SELECT id FROM departments WHERE name = 'IT')),
  ('Brian Otieno', 'brian@supportdesk.local',
   'PLACEHOLDER_BCRYPT_HASH_REPLACE_ME', 'agent',
   (SELECT id FROM departments WHERE name = 'IT')),
  ('Faith Achieng', 'faith@supportdesk.local',
   'PLACEHOLDER_BCRYPT_HASH_REPLACE_ME', 'agent',
   (SELECT id FROM departments WHERE name = 'IT')),
  ('Grace Mwangi', 'grace@supportdesk.local',
   'PLACEHOLDER_BCRYPT_HASH_REPLACE_ME', 'requester',
   (SELECT id FROM departments WHERE name = 'Finance')),
  ('Peter Njeri', 'peter@supportdesk.local',
   'PLACEHOLDER_BCRYPT_HASH_REPLACE_ME', 'requester',
   (SELECT id FROM departments WHERE name = 'Warehouse')),
  ('Kevin Kiprop', 'kevin@supportdesk.local',
   'PLACEHOLDER_BCRYPT_HASH_REPLACE_ME', 'requester',
   (SELECT id FROM departments WHERE name = 'Sales')),
  ('Mary Mutua', 'mary@supportdesk.local',
   'PLACEHOLDER_BCRYPT_HASH_REPLACE_ME', 'requester',
   (SELECT id FROM departments WHERE name = 'HR')),
  ('Daniel Chebet', 'daniel@supportdesk.local',
   'PLACEHOLDER_BCRYPT_HASH_REPLACE_ME', 'requester',
   (SELECT id FROM departments WHERE name = 'Operations'))
ON CONFLICT (email) DO NOTHING;

INSERT INTO assets
  (asset_tag, name, category, serial_number, status, location, assigned_to, department_id)
VALUES
  ('KE-LAP-001', 'Dell Latitude 5440 laptop', 'laptop', 'DL5440KE001', 'in_use',
   'Finance, Head Office Thika',
   (SELECT id FROM users WHERE email = 'grace@supportdesk.local'),
   (SELECT id FROM departments WHERE name = 'Finance')),
  ('KE-LAP-002', 'HP EliteBook 840 laptop', 'laptop', 'HP840KE002', 'in_use',
   'Warehouse, Thika',
   (SELECT id FROM users WHERE email = 'peter@supportdesk.local'),
   (SELECT id FROM departments WHERE name = 'Warehouse')),
  ('KE-PRN-001', 'HP LaserJet Pro M404 printer', 'printer', 'HPLJKE001', 'in_use',
   'Finance, Head Office Thika', NULL,
   (SELECT id FROM departments WHERE name = 'Finance')),
  ('KE-NET-001', 'Cisco Catalyst switch 24 port', 'network', 'CS24KE001', 'in_use',
   'Server room, Head Office Thika', NULL,
   (SELECT id FROM departments WHERE name = 'IT')),
  ('KE-MON-001', 'Dell 24 inch monitor', 'monitor', 'DM24KE001', 'in_store',
   'IT store, Head Office Thika', NULL,
   (SELECT id FROM departments WHERE name = 'IT'))
ON CONFLICT (asset_tag) DO NOTHING;

INSERT INTO kb_articles (title, category, body, author_id) VALUES
  ('Resetting your email password', 'email',
   'Open the password reset page from any browser, enter your work email, and confirm the code sent to your phone. Choose a password of at least 12 characters that you have not used before.',
   (SELECT id FROM users WHERE email = 'brian@supportdesk.local')),
  ('Printer shows offline in Windows', 'hardware',
   'Check the printer is powered on and connected to the office network. Remove the printer in Windows settings, then add it again by its network name. Restart the Print Spooler service if jobs stay stuck in the queue.',
   (SELECT id FROM users WHERE email = 'brian@supportdesk.local')),
  ('Connecting to office Wi-Fi', 'network',
   'Join the Savanna-Staff network using your work email and password. The guest network is for visitors only and cannot reach printers or shared folders.',
   (SELECT id FROM users WHERE email = 'wanjiru@supportdesk.local')),
  ('Requesting access to a shared folder', 'security',
   'Raise a ticket under the security category and name the folder plus your department head. IT confirms approval with the folder owner before granting access.',
   (SELECT id FROM users WHERE email = 'wanjiru@supportdesk.local'))
ON CONFLICT DO NOTHING;

INSERT INTO tickets
  (title, description, category, priority, status, requester_id, assignee_id, department_id, asset_id)
SELECT
  'Finance printer jamming on every second page',
  'The shared printer near the Finance desks jams constantly and month end reports are due today. Paper tray 2 seems to be the problem.',
  'hardware', 'high', 'in_progress',
  (SELECT id FROM users WHERE email = 'grace@supportdesk.local'),
  (SELECT id FROM users WHERE email = 'brian@supportdesk.local'),
  (SELECT id FROM departments WHERE name = 'Finance'),
  (SELECT id FROM assets WHERE asset_tag = 'KE-PRN-001')
WHERE NOT EXISTS (
  SELECT 1 FROM tickets WHERE title = 'Finance printer jamming on every second page'
);

INSERT INTO tickets
  (title, description, category, priority, status, requester_id, assignee_id, department_id)
SELECT
  'Wi-Fi dropping in the Warehouse office',
  'Warehouse scanners and laptops keep losing Wi-Fi since early morning. Dispatch notes cannot sync and the queue is building up.',
  'network', 'critical', 'open',
  (SELECT id FROM users WHERE email = 'peter@supportdesk.local'),
  (SELECT id FROM users WHERE email = 'faith@supportdesk.local'),
  (SELECT id FROM departments WHERE name = 'Warehouse')
WHERE NOT EXISTS (
  SELECT 1 FROM tickets WHERE title = 'Wi-Fi dropping in the Warehouse office'
);

COMMIT;
