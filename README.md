# SupportDesk Pro

SupportDesk Pro is an IT helpdesk and customer support workspace built by Stephen Kimanzi. It brings tickets, SLA clocks, an asset register, a knowledge base, reports and a multi channel inbox concept into one place, using a fictional Kenyan company, Savanna Logistics in Thika and Nairobi, as the sample organisation. Every person, ticket, device and message in the demo data is made up.

The project has two parts that can be explored separately today:

1. A standalone web demo in `index.html` that runs entirely in the browser and saves changes in localStorage.
2. A backend API in `backend/` built with Node.js, Express and PostgreSQL, with JWT login, role checks and unit tested ticket and SLA logic.

## Honest status: simulated channels

Please read this before judging what is live and what is a demonstration.

* The WhatsApp, Messenger, Instagram, Telegram and email conversations shown in the Pro inbox are **simulated demo data**. They illustrate the intended agent workflow. No message is sent to or received from Meta, Telegram or a mail server by the demo, and no real customer account is connected.
* The backend in this repository does not yet ship live channel adapters or webhook receivers. [docs/CHANNELS.md](docs/CHANNELS.md) is a practical setup guide for connecting each provider, and [docs/API.md](docs/API.md) defines the webhook contract to implement.
* The frontend demo is not wired to the backend yet. The demo keeps its own data in localStorage, while the API is a separate, real service that needs PostgreSQL.
* Nothing in this project is connected to a live company system.

That separation is deliberate. The demo proves the workflow in one static file that anyone can open, and the backend plus the channel guides show the path to a production deployment without pretending the integrations are already switched on.

## Features

### Core helpdesk

* One click demo sign in as an admin, an agent or a requester, so the interface can be compared role by role
* Dashboard with open ticket counts, SLA warnings, recent tickets and priority mix
* Ticket queue with search and filters for status, priority, category and assignee
* Ticket detail with comments, internal notes in the API, assignment and status workflow rules
* Live SLA countdowns by priority, with a clear breach state when a target is missed
* Asset register for laptops, printers, phones and network gear, with status, assignment and warranty tracking in the demo
* Searchable knowledge base for repeat questions such as Wi-Fi, password resets, printer faults and VPN access
* Reports on ticket volume, category, status, department, SLA compliance and agent workload
* Activity log and notifications for creations, comments, assignments and SLA breaches
* Demo data seeded relative to the current time, persisted in localStorage, with a reset option

### SupportDesk Pro inbox, simulated

* One inbox concept for WhatsApp, Messenger, Instagram, Telegram and email conversations
* Channel badges, unread states and conversation context beside the ticket queue
* A workflow for turning a conversation into a tracked ticket instead of leaving it in a chat thread
* Canned, consistent replies and internal notes as part of the intended agent flow
* Setup guides for the real providers in [docs/CHANNELS.md](docs/CHANNELS.md), covering tokens, webhooks, verification and provider policy limits such as the WhatsApp and Messenger 24 hour messaging windows

### Backend API

* JWT login with bcrypt password checks, tokens valid for 8 hours
* Role based access for `admin`, `agent` and `requester` accounts
* Requesters only ever see and comment on their own tickets
* Ticket status transitions enforced on the server, so a closed ticket cannot jump straight back to in progress
* SLA deadline and breach flag calculated on every ticket response
* Internal notes hidden from requesters
* Activity log entries for ticket creation, updates and comments
* Asset, user and knowledge base endpoints
* Parameterised SQL queries throughout, with validation in `backend/src/lib`
* Unit tests for the pure business logic that need no database

## Architecture

```mermaid
flowchart LR
    subgraph Demo["Browser demo, works today"]
        UI["SupportDesk Pro demo<br/>index.html"]
        LS[("localStorage<br/>demo data")]
        Sim["Simulated inbox<br/>WhatsApp, Messenger, Instagram,<br/>Telegram, email"]
        UI --> LS
        UI --> Sim
    end

    subgraph Server["Backend, in this repository"]
        API["Express API<br/>backend/src/server.js"]
        Auth["JWT auth and role checks<br/>backend/src/middleware/auth.js"]
        Logic["Ticket and SLA logic<br/>backend/src/lib"]
        DB[("PostgreSQL<br/>backend/schema.sql")]
        API --> Auth
        API --> Logic
        API --> DB
    end

    subgraph Providers["Real providers, integration guides only"]
        WA["WhatsApp Cloud API"]
        Meta["Messenger and Instagram"]
        TG["Telegram Bot API"]
        Mail["Email inbound or piping"]
    end

    UI -. planned wiring .-> API
    WA -. webhook adapter to build .-> API
    Meta -. webhook adapter to build .-> API
    TG -. webhook adapter to build .-> API
    Mail -. inbound adapter to build .-> API
```

Solid lines are code that exists in this repository. Dashed lines are the next integration steps. The demo is useful on its own, the API is useful on its own, and joining them is the main roadmap item.

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend demo | HTML, CSS and vanilla JavaScript in a single `index.html`, localStorage for persistence |
| Backend | Node.js 18 or newer, Express 4 |
| Database | PostgreSQL, accessed with the `pg` driver and parameterised queries |
| Auth | JSON Web Tokens with `jsonwebtoken`, passwords hashed with `bcryptjs` |
| Config | `dotenv` with a local `.env` file that is never committed |
| Tests | Built in Node test runner, no extra test framework |
| Deployment options | Linux with systemd and nginx, or Docker with PostgreSQL |
| Mobile roadmap | React Native and Expo with TypeScript, sharing the same API |

## Quickstart: demo

Option 1, open the file directly:

1. Clone or download this repository.
2. Open `index.html` in any modern browser.
3. Pick a role on the sign in screen and start exploring.

Option 2, serve it locally:

```bash
cd supportdesk
python3 -m http.server 8000
```

Then open `http://localhost:8000` in your browser. The same static file can be published on GitHub Pages or any static host. Changes are saved in localStorage on your own device and can be cleared with the demo reset option.

### Demo accounts

The demo needs no password. Pick a person on the sign in screen:

| Person | Role | Department | What they can do |
| --- | --- | --- | --- |
| Wanjiru Kamau | Admin | IT | Full access to tickets, reports, assets and articles |
| Brian Otieno | Agent | IT | Works the queue, assigns and resolves tickets |
| Grace Mwangi | Requester | Finance | Raises tickets and follows only her own requests |

All three people are fictional. The backend seed data uses the same fictional people, with placeholder password hashes that must be replaced before backend login will work.

## Quickstart: backend

You need Node.js 18 or newer and a running PostgreSQL server.

```bash
createdb supportdesk
cd backend
psql supportdesk -f schema.sql
cp .env.example .env
npm install
npm test
npm start
```

Edit `.env` before starting, with your real database connection string and a long random JWT secret. The API listens on port 4000 by default. Check it is alive:

```bash
curl http://localhost:4000/api/health
```

A healthy response looks like this:

```json
{ "status": "ok", "database": "connected" }
```

Before the first backend login, replace the placeholder password hashes in the `users` table. The comment at the top of `backend/schema.sql` shows how to generate a bcrypt hash and update a user row. Never use the demo people or a shared password in a real deployment.

### Environment variables

| Variable | Purpose | Example |
| --- | --- | --- |
| `DATABASE_URL` | PostgreSQL connection string | `postgres://supportdesk:change-me@localhost:5432/supportdesk` |
| `JWT_SECRET` | Secret used to sign login tokens | A long random string you generate yourself |
| `PORT` | Port the API listens on | `4000` |

Channel provider variables such as WhatsApp tokens and Telegram bot tokens are listed in [docs/CHANNELS.md](docs/CHANNELS.md). They are only needed once the channel adapters are built, and they belong in the server environment or a secret manager, never in the frontend or in git.

## API summary

All endpoints except health and login need an `Authorization: Bearer <token>` header. Full request and response examples, error codes and the webhook payloads are in [docs/API.md](docs/API.md).

| Method | Endpoint | Who | Purpose |
| --- | --- | --- | --- |
| GET | `/api/health` | Anyone | Service and database health check |
| POST | `/api/auth/login` | Anyone | Log in with email and password, returns a JWT |
| GET | `/api/auth/me` | Signed in | Current user profile |
| GET | `/api/tickets` | Signed in | List tickets, with `status`, `priority`, `category`, `assignee` and `search` filters |
| POST | `/api/tickets` | Signed in | Create a ticket |
| GET | `/api/tickets/:id` | Signed in | One ticket with comments and activity |
| PATCH | `/api/tickets/:id` | Admin, agent | Change status, priority or assignee, with workflow validation |
| POST | `/api/tickets/:id/comments` | Signed in | Add a comment or an internal note |
| GET | `/api/assets` | Signed in | List assets, with `status`, `category` and `search` filters |
| POST | `/api/assets` | Admin, agent | Register a new asset |
| PATCH | `/api/assets/:id` | Admin, agent | Update an asset |
| GET | `/api/users` | Admin, agent | List staff who can be assigned tickets |
| GET | `/api/kb` | Signed in | List knowledge base articles, with `search` and `category` filters |
| GET | `/api/kb/:id` | Signed in | Read one article |

Ticket categories are `hardware`, `network`, `software`, `email`, `telephony`, `security` and `facilities`. Ticket statuses move through `open`, `in_progress`, `on_hold`, `resolved` and `closed`. A resolved or closed ticket can be reopened to `open`.

### SLA policy

Each priority carries a target resolution time counted from creation. The API returns the deadline and a breach flag with every ticket, and the demo shows a live countdown.

| Priority | Target resolution | Typical example |
| --- | --- | --- |
| Critical | 4 hours | Warehouse Wi-Fi down, dispatch cannot sync |
| High | 8 hours | Finance printer jamming on report day |
| Medium | 24 hours | Outlook keeps asking for a password |
| Low | 72 hours | New monitor request for a spare desk |

## Documentation

| Document | What it covers |
| --- | --- |
| [docs/CHANNELS.md](docs/CHANNELS.md) | Step by step setup for WhatsApp Cloud API, Messenger and Instagram, a Telegram bot and email piping, plus testing and go live checklists |
| [docs/SECURITY.md](docs/SECURITY.md) | Auth, webhook verification, secrets, Kenya Data Protection Act, POPIA and GDPR duties, retention and backups |
| [docs/API.md](docs/API.md) | Implemented endpoints, auth, errors, enums and inbound and outbound webhook payloads |

## Deployment on Linux

The backend runs well on a small Linux server or VPS with PostgreSQL on the same machine or on a managed database service. Two supported shapes are described below. Whichever you choose, serve the API over HTTPS, keep `.env` readable only by the service account, and read [docs/SECURITY.md](docs/SECURITY.md) before exposing it to real users.

### Option A: systemd and nginx

1. Install Node.js and PostgreSQL, create the database, and load `backend/schema.sql` as in the quickstart.
2. Copy the project to the server, for example to `/srv/supportdesk`, run `npm install` inside `backend`, and create `backend/.env` with production values.
3. Create a dedicated service user and restrict the environment file:

```bash
sudo useradd --system --home /srv/supportdesk --shell /usr/sbin/nologin supportdesk
sudo chown -R supportdesk:supportdesk /srv/supportdesk
sudo chmod 600 /srv/supportdesk/backend/.env
```

4. Add a systemd unit at `/etc/systemd/system/supportdesk.service`:

```ini
[Unit]
Description=SupportDesk Pro API
After=network.target postgresql.service

[Service]
Type=simple
User=supportdesk
WorkingDirectory=/srv/supportdesk/backend
EnvironmentFile=/srv/supportdesk/backend/.env
ExecStart=/usr/bin/node src/server.js
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

5. Enable and start it:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now supportdesk
sudo systemctl status supportdesk
journalctl -u supportdesk -f
```

6. Put nginx in front of the API so it is reachable on the standard web ports, and so the static demo can be served from the same site if you wish:

```nginx
server {
    listen 80;
    server_name helpdesk.example.co.ke;

    root /srv/supportdesk;
    index index.html;

    location /api/ {
        proxy_pass http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location / {
        try_files $uri $uri/ =404;
    }
}
```

7. Add HTTPS with a free certificate, for example through Certbot, redirect HTTP to HTTPS, and point your DNS record at the server. Webhook providers require a public HTTPS URL with a valid certificate, so finish this step before connecting any channel.

### Option B: Docker

A production Dockerfile and docker-compose.yml ship at the repository root (app, PostgreSQL 16, Redis, optional nginx proxy profile, migrate on start, non-root, healthcheck).

```bash
cp backend/.env.example backend/.env   # set real secrets first
docker compose up -d --build
docker compose --profile proxy up -d   # optional nginx reverse proxy
```

Compose defaults are for local development only. Set a real database password and JWT and webhook secrets before any public deployment, and terminate TLS at nginx or your load balancer.

## Roadmap

* Wire the web frontend to the backend API, keeping the localStorage demo as an offline showcase
* Build the channel adapters and webhook receivers described in [docs/CHANNELS.md](docs/CHANNELS.md) and [docs/API.md](docs/API.md), starting with email and Telegram, then WhatsApp
* Email and push notifications when tickets are assigned, updated or close to breaching SLA
* File attachments on tickets, starting with photos of faulty hardware, with type checks and malware scanning
* Admin screens for managing users, departments, knowledge base articles and channel settings
* Rate limiting, refresh tokens and an audit trail review before any public production launch
* CSV export for reports, plus a monthly summary for management
* Business hours aware SLA clocks, so weekends and public holidays pause the countdown
* A React Native and Expo companion app sharing this API, with secure token storage, QR asset lookup and push alerts

## Project structure

```text
index.html              Frontend demo, runs standalone in the browser
README.md               This file
PORTFOLIO_SNIPPET.md    Ready to paste portfolio copy
docs/
  CHANNELS.md           WhatsApp, Messenger, Instagram, Telegram and email setup
  SECURITY.md           Privacy, auth, webhooks, retention and backups
  API.md                Endpoints, auth and webhook payloads
backend/
  schema.sql            PostgreSQL tables, indexes and seed data
  src/
    server.js           Express app and route mounting
    db.js               PostgreSQL connection pool
    middleware/auth.js  JWT verification and role checks
    lib/sla.js          SLA deadlines, breach checks, averages
    lib/tickets.js      Validation, status workflow, statistics
    routes/             Auth, tickets, assets, users and knowledge base
  tests/                Unit tests for the pure business logic
```

## Author

Built by **Stephen Kimanzi**, a React Native and Expo developer and IT support practitioner based in Thika, Kenya. SupportDesk Pro draws on both sides of that work: the daily reality of a busy support desk, and the web and mobile tools that make it easier to run.

GitHub: [ibeStephen](https://github.com/ibeStephen)

## License

MIT. See [LICENSE](LICENSE) for details.
