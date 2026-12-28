-- SupportDesk Pro -- multi-tenant PostgreSQL schema (PostgreSQL 15+).
--
-- Apply:  npm run db:migrate          (or: psql "$DATABASE_URL" -f schema.sql)
-- The script is idempotent (IF NOT EXISTS / ON CONFLICT) and safe to re-run.
--
-- Tenancy model: every tenant-owned table carries org_id, a UNIQUE(org_id,id)
-- key, and composite foreign keys (org_id, <ref>_id) -> parent(org_id, id),
-- so a row can never reference another organisation's data even if the
-- application layer forgets a WHERE org_id = $1 filter. Application queries
-- still scope by org_id on every read and write (defence in depth).
--
-- Demo seed: one fictional organisation (Savanna Logistics) with placeholder
-- password hashes that cannot log in. Register a real workspace through
-- POST /api/auth/register, or replace a hash:
--   node -e "console.log(require('bcryptjs').hashSync('your-password', 12))"
--   UPDATE users SET password_hash = '<hash>' WHERE email = 'wanjiru@supportdesk.local';

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- updated_at maintenance ------------------------------------------------------
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Organisations ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS organizations (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL CHECK (char_length(name) BETWEEN 2 AND 120),
  slug        TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  plan        TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'starter', 'growth', 'enterprise')),
  settings    JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Departments & teams ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS departments (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  location    TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, name)
);

CREATE TABLE IF NOT EXISTS teams (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  description TEXT,
  -- round_robin | least_loaded | manual (see src/lib/assignment.js)
  assignment_strategy TEXT NOT NULL DEFAULT 'round_robin'
    CHECK (assignment_strategy IN ('round_robin', 'least_loaded', 'manual')),
  last_assigned_user_id UUID,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, name)
);

-- Users (staff + internal requesters; external customers are separate) -------
CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'agent'
    CHECK (role IN ('owner', 'admin', 'agent', 'requester')),
  department_id UUID,
  team_id       UUID,
  skills        TEXT[] NOT NULL DEFAULT '{}',
  capacity      INTEGER NOT NULL DEFAULT 20 CHECK (capacity > 0),
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  is_online     BOOLEAN NOT NULL DEFAULT FALSE,
  last_login_at TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, department_id) REFERENCES departments(org_id, id) ON DELETE SET NULL (department_id),
  FOREIGN KEY (org_id, team_id) REFERENCES teams(org_id, id) ON DELETE SET NULL (team_id)
);

-- teams.last_assigned_user_id can only be wired up once users exists.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'teams_last_assigned_fk') THEN
    ALTER TABLE teams ADD CONSTRAINT teams_last_assigned_fk
      FOREIGN KEY (org_id, last_assigned_user_id) REFERENCES users(org_id, id) ON DELETE SET NULL (last_assigned_user_id);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS team_members (
  org_id     UUID NOT NULL,
  team_id    UUID NOT NULL,
  user_id    UUID NOT NULL,
  is_lead    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (team_id, user_id),
  FOREIGN KEY (org_id, team_id) REFERENCES teams(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, user_id) REFERENCES users(org_id, id) ON DELETE CASCADE
);

-- Channels (one row per connected inbox / provider account) -------------------
CREATE TABLE IF NOT EXISTS channels (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  type        TEXT NOT NULL CHECK (type IN ('whatsapp', 'messenger', 'telegram', 'email', 'webchat', 'sms')),
  name        TEXT NOT NULL,
  -- Provider-side identifier, e.g. WhatsApp phone_number_id, page id, bot id.
  external_id TEXT,
  team_id     UUID,
  settings    JSONB NOT NULL DEFAULT '{}'::jsonb,  -- e.g. {"chatbot_enabled": true}
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, type, external_id),
  FOREIGN KEY (org_id, team_id) REFERENCES teams(org_id, id) ON DELETE SET NULL (team_id)
);

-- Customers (external end users reached over channels) ------------------------
CREATE TABLE IF NOT EXISTS customers (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name        TEXT,
  email       TEXT,
  phone       TEXT,
  -- Provider identity on the source channel (wa_id, PSID, telegram user id).
  external_id TEXT,
  source_channel TEXT CHECK (source_channel IN ('whatsapp', 'messenger', 'telegram', 'email', 'webchat', 'sms')),
  tags        TEXT[] NOT NULL DEFAULT '{}',
  metadata    JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, source_channel, external_id)
);

-- Conversations ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS conversations (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL,
  channel_id  UUID,
  channel_type TEXT NOT NULL DEFAULT 'webchat'
    CHECK (channel_type IN ('whatsapp', 'messenger', 'telegram', 'email', 'webchat', 'sms')),
  -- Provider thread id (wa_id, PSID, chat id, email thread); unique per channel.
  external_thread_id TEXT,
  subject     TEXT,
  status      TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'pending', 'on_hold', 'resolved', 'closed')),
  priority    TEXT NOT NULL DEFAULT 'medium'
    CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  assignee_id UUID,
  team_id     UUID,
  tags        TEXT[] NOT NULL DEFAULT '{}',
  first_response_due_at TIMESTAMPTZ,
  resolution_due_at     TIMESTAMPTZ,
  first_responded_at    TIMESTAMPTZ,
  resolved_at           TIMESTAMPTZ,
  last_message_at       TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, channel_type, external_thread_id),
  FOREIGN KEY (org_id, customer_id) REFERENCES customers(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, channel_id) REFERENCES channels(org_id, id) ON DELETE SET NULL (channel_id),
  FOREIGN KEY (org_id, assignee_id) REFERENCES users(org_id, id) ON DELETE SET NULL (assignee_id),
  FOREIGN KEY (org_id, team_id) REFERENCES teams(org_id, id) ON DELETE SET NULL (team_id)
);

-- Messages --------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS messages (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          UUID NOT NULL,
  conversation_id UUID NOT NULL,
  sender_type     TEXT NOT NULL CHECK (sender_type IN ('customer', 'agent', 'bot', 'system')),
  sender_user_id  UUID,
  customer_id     UUID,
  direction       TEXT NOT NULL DEFAULT 'inbound' CHECK (direction IN ('inbound', 'outbound')),
  kind            TEXT NOT NULL DEFAULT 'text' CHECK (kind IN ('text', 'note', 'image', 'file', 'system')),
  body            TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 10000),
  is_internal     BOOLEAN NOT NULL DEFAULT FALSE,
  -- Provider message id; unique so redelivered webhooks cannot duplicate.
  external_id     TEXT,
  delivery_status TEXT NOT NULL DEFAULT 'received'
    CHECK (delivery_status IN ('received', 'queued', 'sent', 'delivered', 'read', 'failed')),
  metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, external_id),
  FOREIGN KEY (org_id, conversation_id) REFERENCES conversations(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, sender_user_id) REFERENCES users(org_id, id) ON DELETE SET NULL (sender_user_id),
  FOREIGN KEY (org_id, customer_id) REFERENCES customers(org_id, id) ON DELETE SET NULL (customer_id)
);

-- Assets (IT inventory, kept from the original helpdesk) -----------------------
CREATE TABLE IF NOT EXISTS assets (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  asset_tag     TEXT NOT NULL,
  name          TEXT NOT NULL,
  category      TEXT NOT NULL,
  serial_number TEXT,
  status        TEXT NOT NULL DEFAULT 'in_store'
    CHECK (status IN ('in_use', 'in_store', 'under_repair', 'retired')),
  location      TEXT,
  assigned_to   UUID,
  department_id UUID,
  purchase_date DATE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, asset_tag),
  FOREIGN KEY (org_id, assigned_to) REFERENCES users(org_id, id) ON DELETE SET NULL (assigned_to),
  FOREIGN KEY (org_id, department_id) REFERENCES departments(org_id, id) ON DELETE SET NULL (department_id)
);

-- Tickets ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tickets (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  conversation_id UUID,
  customer_id     UUID,
  title           TEXT NOT NULL CHECK (char_length(title) BETWEEN 3 AND 200),
  description     TEXT NOT NULL CHECK (char_length(description) BETWEEN 10 AND 5000),
  category        TEXT NOT NULL DEFAULT 'hardware'
    CHECK (category IN ('hardware', 'network', 'software', 'email', 'telephony',
                        'security', 'facilities', 'general', 'billing', 'account', 'technical')),
  priority        TEXT NOT NULL DEFAULT 'medium'
    CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  status          TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'in_progress', 'on_hold', 'resolved', 'closed')),
  requester_id    UUID,
  assignee_id     UUID,
  department_id   UUID,
  team_id         UUID,
  asset_id        UUID,
  tags            TEXT[] NOT NULL DEFAULT '{}',
  first_response_due_at TIMESTAMPTZ,
  resolution_due_at     TIMESTAMPTZ,
  first_responded_at    TIMESTAMPTZ,
  resolved_at           TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  CHECK (requester_id IS NOT NULL OR customer_id IS NOT NULL),
  FOREIGN KEY (org_id, conversation_id) REFERENCES conversations(org_id, id) ON DELETE SET NULL (conversation_id),
  FOREIGN KEY (org_id, customer_id) REFERENCES customers(org_id, id) ON DELETE SET NULL (customer_id),
  FOREIGN KEY (org_id, requester_id) REFERENCES users(org_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (org_id, assignee_id) REFERENCES users(org_id, id) ON DELETE SET NULL (assignee_id),
  FOREIGN KEY (org_id, department_id) REFERENCES departments(org_id, id) ON DELETE SET NULL (department_id),
  FOREIGN KEY (org_id, team_id) REFERENCES teams(org_id, id) ON DELETE SET NULL (team_id),
  FOREIGN KEY (org_id, asset_id) REFERENCES assets(org_id, id) ON DELETE SET NULL (asset_id)
);

CREATE TABLE IF NOT EXISTS ticket_comments (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      UUID NOT NULL,
  ticket_id   UUID NOT NULL,
  author_id   UUID NOT NULL,
  body        TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 10000),
  is_internal BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, ticket_id) REFERENCES tickets(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, author_id) REFERENCES users(org_id, id) ON DELETE RESTRICT
);

-- Knowledge base --------------------------------------------------------------
CREATE TABLE IF NOT EXISTS kb_articles (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  slug        TEXT NOT NULL,
  category    TEXT NOT NULL DEFAULT 'general',
  body        TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  tags        TEXT[] NOT NULL DEFAULT '{}',
  author_id   UUID,
  view_count  INTEGER NOT NULL DEFAULT 0,
  helpful_count INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, slug),
  FOREIGN KEY (org_id, author_id) REFERENCES users(org_id, id) ON DELETE SET NULL (author_id)
);

-- Automations -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS automations (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  trigger_type TEXT NOT NULL CHECK (trigger_type IN
    ('conversation_created', 'message_received', 'ticket_created', 'ticket_updated',
     'sla_at_risk', 'sla_breached', 'keyword')),
  conditions   JSONB NOT NULL DEFAULT '{}'::jsonb,
  actions      JSONB NOT NULL DEFAULT '[]'::jsonb,
  enabled      BOOLEAN NOT NULL DEFAULT TRUE,
  priority     INTEGER NOT NULL DEFAULT 100,
  run_count    INTEGER NOT NULL DEFAULT 0,
  created_by   UUID,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, created_by) REFERENCES users(org_id, id) ON DELETE SET NULL (created_by)
);

-- Audit log (append-only) -----------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_logs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      UUID REFERENCES organizations(id) ON DELETE CASCADE,
  actor_id    UUID,
  actor_type  TEXT NOT NULL DEFAULT 'user' CHECK (actor_type IN ('user', 'system', 'bot', 'webhook')),
  action      TEXT NOT NULL,
  entity_type TEXT,
  entity_id   UUID,
  metadata    JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address  INET,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Refresh tokens (hashed, rotating, family reuse detection) -------------------
CREATE TABLE IF NOT EXISTS refresh_tokens (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       UUID NOT NULL,
  user_id      UUID NOT NULL,
  token_hash   TEXT NOT NULL UNIQUE,
  family_id    UUID NOT NULL,
  replaced_by  UUID REFERENCES refresh_tokens(id) ON DELETE SET NULL,
  expires_at   TIMESTAMPTZ NOT NULL,
  revoked_at   TIMESTAMPTZ,
  user_agent   TEXT,
  ip_address   INET,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id, user_id) REFERENCES users(org_id, id) ON DELETE CASCADE
);

-- Webhook events: idempotency ledger ------------------------------------------
-- Insert-first with ON CONFLICT (provider, idempotency_key) DO NOTHING:
-- a redelivered event inserts nothing and is acknowledged as a duplicate.
CREATE TABLE IF NOT EXISTS webhook_events (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          UUID REFERENCES organizations(id) ON DELETE CASCADE,
  provider        TEXT NOT NULL CHECK (provider IN ('whatsapp', 'messenger', 'telegram', 'email')),
  event_id        TEXT,
  idempotency_key TEXT NOT NULL,
  signature_valid BOOLEAN NOT NULL DEFAULT FALSE,
  status          TEXT NOT NULL DEFAULT 'received'
    CHECK (status IN ('received', 'processed', 'duplicate', 'ignored', 'failed')),
  payload         JSONB NOT NULL DEFAULT '{}'::jsonb,
  error           TEXT,
  processed_at    TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider, idempotency_key)
);

-- Notifications ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS notifications (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     UUID NOT NULL,
  user_id    UUID NOT NULL,
  ticket_id  UUID,
  conversation_id UUID,
  message    TEXT NOT NULL,
  is_read    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id, user_id) REFERENCES users(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, ticket_id) REFERENCES tickets(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, conversation_id) REFERENCES conversations(org_id, id) ON DELETE CASCADE
);

-- Indexes (tenant-scoped access patterns first) -------------------------------
CREATE INDEX IF NOT EXISTS idx_users_org_role        ON users(org_id, role) WHERE is_active;
CREATE INDEX IF NOT EXISTS idx_departments_org       ON departments(org_id);
CREATE INDEX IF NOT EXISTS idx_teams_org             ON teams(org_id);
CREATE INDEX IF NOT EXISTS idx_channels_org_type     ON channels(org_id, type) WHERE is_active;
CREATE INDEX IF NOT EXISTS idx_customers_org_email   ON customers(org_id, lower(email));
CREATE INDEX IF NOT EXISTS idx_conversations_inbox   ON conversations(org_id, status, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_conversations_assignee ON conversations(org_id, assignee_id, status);
CREATE INDEX IF NOT EXISTS idx_conversations_sla     ON conversations(org_id, resolution_due_at)
  WHERE status NOT IN ('resolved', 'closed');
CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_tickets_org_status    ON tickets(org_id, status, priority);
CREATE INDEX IF NOT EXISTS idx_tickets_assignee      ON tickets(org_id, assignee_id, status);
CREATE INDEX IF NOT EXISTS idx_tickets_requester     ON tickets(org_id, requester_id);
CREATE INDEX IF NOT EXISTS idx_tickets_created       ON tickets(org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tickets_sla           ON tickets(org_id, resolution_due_at)
  WHERE status NOT IN ('resolved', 'closed');
CREATE INDEX IF NOT EXISTS idx_ticket_comments_ticket ON ticket_comments(ticket_id, created_at);
CREATE INDEX IF NOT EXISTS idx_kb_org_status         ON kb_articles(org_id, status, category);
CREATE INDEX IF NOT EXISTS idx_kb_search             ON kb_articles
  USING gin (to_tsvector('english', title || ' ' || body));
CREATE INDEX IF NOT EXISTS idx_automations_trigger   ON automations(org_id, trigger_type) WHERE enabled;
CREATE INDEX IF NOT EXISTS idx_audit_org_created     ON audit_logs(org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_entity          ON audit_logs(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_refresh_user          ON refresh_tokens(user_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_refresh_family        ON refresh_tokens(family_id);
CREATE INDEX IF NOT EXISTS idx_webhook_org_created   ON webhook_events(org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_user    ON notifications(user_id, is_read);
CREATE INDEX IF NOT EXISTS idx_assets_org_status     ON assets(org_id, status);

-- updated_at triggers ---------------------------------------------------------
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['organizations','departments','teams','users','channels',
    'customers','conversations','assets','tickets','kb_articles','automations']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_updated_at ON %I', t, t);
    EXECUTE format('CREATE TRIGGER trg_%s_updated_at BEFORE UPDATE ON %I
                    FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t, t);
  END LOOP;
END $$;

-- Demo seed (fictional; placeholder hashes cannot log in) ---------------------
INSERT INTO organizations (id, name, slug, plan, settings) VALUES
  ('11111111-1111-4111-8111-111111111111', 'Savanna Logistics', 'savanna-logistics', 'growth',
   '{"timezone": "Africa/Nairobi", "chatbot_enabled": true}'::jsonb)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO departments (org_id, name, location)
SELECT o.id, d.name, d.location FROM organizations o
CROSS JOIN (VALUES
  ('IT', 'Head Office, Thika'), ('Finance', 'Head Office, Thika'),
  ('HR', 'Head Office, Thika'), ('Operations', 'Nairobi Depot'),
  ('Sales', 'Nairobi Office'), ('Warehouse', 'Thika Warehouse')
) AS d(name, location)
WHERE o.slug = 'savanna-logistics'
ON CONFLICT (org_id, name) DO NOTHING;

INSERT INTO teams (org_id, name, description, assignment_strategy)
SELECT o.id, t.name, t.description, 'round_robin' FROM organizations o
CROSS JOIN (VALUES
  ('IT Support', 'Internal IT helpdesk'), ('Customer Support', 'External customer conversations')
) AS t(name, description)
WHERE o.slug = 'savanna-logistics'
ON CONFLICT (org_id, name) DO NOTHING;

INSERT INTO users (org_id, name, email, password_hash, role, department_id, team_id, skills)
SELECT o.id, u.name, u.email, 'PLACEHOLDER_BCRYPT_HASH_REPLACE_ME', u.role,
  (SELECT id FROM departments WHERE org_id = o.id AND name = u.dept),
  (SELECT id FROM teams WHERE org_id = o.id AND name = 'IT Support'),
  u.skills
FROM organizations o
CROSS JOIN (VALUES
  ('Wanjiru Kamau', 'wanjiru@supportdesk.local', 'owner',     'IT',        ARRAY['network','security']),
  ('Brian Otieno',  'brian@supportdesk.local',   'admin',     'IT',        ARRAY['hardware','software']),
  ('Faith Achieng', 'faith@supportdesk.local',   'agent',     'IT',        ARRAY['network','email']),
  ('Grace Mwangi',  'grace@supportdesk.local',   'requester', 'Finance',   ARRAY[]::TEXT[]),
  ('Peter Njeri',   'peter@supportdesk.local',   'requester', 'Warehouse', ARRAY[]::TEXT[]),
  ('Kevin Kiprop',  'kevin@supportdesk.local',   'requester', 'Sales',     ARRAY[]::TEXT[]),
  ('Mary Mutua',    'mary@supportdesk.local',    'requester', 'HR',        ARRAY[]::TEXT[]),
  ('Daniel Chebet', 'daniel@supportdesk.local',  'requester', 'Operations',ARRAY[]::TEXT[])
) AS u(name, email, role, dept, skills)
WHERE o.slug = 'savanna-logistics'
ON CONFLICT (email) DO NOTHING;

INSERT INTO channels (org_id, type, name, external_id, team_id, settings)
SELECT o.id, c.type, c.name, c.external_id,
  (SELECT id FROM teams WHERE org_id = o.id AND name = 'Customer Support'),
  '{"chatbot_enabled": true}'::jsonb
FROM organizations o
CROSS JOIN (VALUES
  ('whatsapp',  'WhatsApp Business', 'demo-whatsapp-number'),
  ('messenger', 'Facebook Page',     'demo-page-id'),
  ('telegram',  'Telegram Bot',      'demo-bot-id'),
  ('email',     'Support Inbox',     'support@supportdesk.local'),
  ('webchat',   'Website Chat',      'demo-webchat')
) AS c(type, name, external_id)
WHERE o.slug = 'savanna-logistics'
ON CONFLICT (org_id, type, external_id) DO NOTHING;

INSERT INTO kb_articles (org_id, title, slug, category, body, status, author_id)
SELECT o.id, a.title, a.slug, a.category, a.body, 'published',
  (SELECT id FROM users WHERE email = 'brian@supportdesk.local')
FROM organizations o
CROSS JOIN (VALUES
  ('Resetting your email password', 'resetting-your-email-password', 'email',
   'Open the password reset page from any browser, enter your work email, and confirm the code sent to your phone. Choose a password of at least 12 characters that you have not used before.'),
  ('Printer shows offline in Windows', 'printer-shows-offline-in-windows', 'hardware',
   'Check the printer is powered on and connected to the office network. Remove the printer in Windows settings, then add it again by its network name. Restart the Print Spooler service if jobs stay stuck in the queue.'),
  ('Connecting to office Wi-Fi', 'connecting-to-office-wi-fi', 'network',
   'Join the Savanna-Staff network using your work email and password. The guest network is for visitors only and cannot reach printers or shared folders.')
) AS a(title, slug, category, body)
WHERE o.slug = 'savanna-logistics'
ON CONFLICT (org_id, slug) DO NOTHING;

INSERT INTO automations (org_id, name, trigger_type, conditions, actions, priority)
SELECT o.id, 'Auto-assign critical conversations', 'conversation_created',
  '{"field":"priority","op":"eq","value":"critical"}'::jsonb,
  '[{"type":"assign_round_robin"},{"type":"notify","message":"Critical conversation needs attention"}]'::jsonb,
  10
FROM organizations o WHERE o.slug = 'savanna-logistics'
AND NOT EXISTS (SELECT 1 FROM automations WHERE org_id = o.id AND name = 'Auto-assign critical conversations');

COMMIT;
