# SupportDesk

SupportDesk is an IT helpdesk system for a busy office: tickets with SLA countdowns, an asset register, a knowledge base, reports and an activity log. It is built around Savanna Logistics, a fictional company with offices in Thika and Nairobi, so every person, ticket and device in the sample data is made up.

## Honest status

The frontend demo works standalone. Open `index.html` in a browser, or visit the GitHub Pages deployment, and everything runs in the page with data saved in localStorage. No server and no account are needed.

The backend in the `backend` folder is a real Express and PostgreSQL API with JWT login, role checks and tested business logic. It needs a PostgreSQL database before it can run, and the frontend is not wired to it yet. Wiring the two together is the next step on the roadmap below. Nothing in this project is connected to a live company system.

## Features

Frontend demo:

* One click sign in as an admin, an agent or a requester, so you can see how the system changes for each role
* Dashboard with open ticket counts, SLA warnings and recent activity
* Ticket queue with search and filters for status, priority, category and assignee
* Ticket detail with comments, assignment and status changes
* Asset register for laptops, printers, phones, network gear and more, with status and warranty tracking
* Knowledge base with searchable help articles for common problems
* Reports on ticket volume, resolution time and SLA performance
* Activity log and notifications
* Data persists in localStorage, with a reset button to restore the sample data

Backend API:

* JWT login with bcrypt password checks and role based access for admin, agent and requester accounts
* Requesters only ever see their own tickets
* Ticket workflow rules enforced on the server, so a closed ticket cannot jump straight back to in progress
* SLA deadline and breach flag calculated on every ticket response
* Internal notes that requesters cannot see
* Activity log entries written for ticket creation, updates and comments
* Asset and knowledge base endpoints
* Pure business logic in `backend/src/lib`, covered by unit tests that need no database

## Architecture

```mermaid
flowchart LR
  Browser["Web demo<br/>index.html and localStorage"]
  Mobile["Mobile companion<br/>React Native and Expo, roadmap"]
  API["Express API<br/>backend/src/server.js"]
  Auth["JWT auth<br/>role checks"]
  DB[("PostgreSQL<br/>backend/schema.sql")]
  Browser -. planned wiring .-> API
  Mobile ==> API
  API ==> Auth
  API ==> DB
```

Today the web demo runs on its own in the browser. The dashed line is the planned connection to the API. The mobile companion is a roadmap item that will talk to the same API.

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend demo | HTML, CSS and vanilla JavaScript in a single `index.html`, localStorage for persistence |
| Backend | Node.js and Express |
| Database | PostgreSQL, accessed with the `pg` driver and parameterised queries |
| Auth | JSON Web Tokens with `jsonwebtoken`, passwords hashed with `bcryptjs` |
| Config | `dotenv` with a local `.env` file that is never committed |
| Tests | Built in Node test runner, no extra test framework |
| Mobile roadmap | React Native and Expo with TypeScript |

## Quick start: frontend demo

Option 1: open the file directly.

1. Clone or download this repository.
2. Open `index.html` in any modern browser.
3. Pick a role on the sign in screen and start exploring.

Option 2: use GitHub Pages. The same `index.html` is published as a static page, so the demo runs entirely in your browser. Your changes are saved in localStorage on your own device and can be cleared with the Reset demo button.

## Demo accounts

The frontend demo needs no password. Pick a person on the sign in screen:

| Person | Role | Department | What they can do |
| --- | --- | --- | --- |
| Wanjiru Kamau | Admin | IT | Full access to every ticket, report, asset and article |
| Brian Otieno | Agent | IT | Works the queue, assigns and resolves tickets |
| Grace Mwangi | Requester | Finance | Raises tickets and follows only her own requests |

The backend seed data uses the same fictional people. Their seeded password hashes are placeholders on purpose, so backend login stays locked until you generate real bcrypt hashes as described in `backend/schema.sql`.

## Quick start: backend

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

Then edit `.env` with your real database connection string and a long random JWT secret. The API listens on port 4000 by default. Check it is alive:

```bash
curl http://localhost:4000/api/health
```

Before the first backend login, replace the placeholder password hashes in the `users` table. The comment at the top of `backend/schema.sql` shows how to generate a bcrypt hash and update a user row.

### Environment variables

| Variable | Purpose | Example |
| --- | --- | --- |
| `DATABASE_URL` | PostgreSQL connection string | `postgres://supportdesk_user:change_me@localhost:5432/supportdesk` |
| `JWT_SECRET` | Secret used to sign login tokens | A long random string you generate yourself |
| `PORT` | Port the API listens on | `4000` |

## API reference

All endpoints except health and login need an `Authorization: Bearer <token>` header.

| Method | Endpoint | Who | Purpose |
| --- | --- | --- | --- |
| GET | `/api/health` | Anyone | Service and database health check |
| POST | `/api/auth/login` | Anyone | Log in with email and password, returns a JWT |
| GET | `/api/auth/me` | Signed in | Current user profile |
| GET | `/api/tickets` | Signed in | List tickets. Filters: `status`, `priority`, `category`, `assignee`, `search`. Requesters see only their own |
| POST | `/api/tickets` | Signed in | Create a ticket |
| GET | `/api/tickets/:id` | Signed in | One ticket with comments and activity |
| PATCH | `/api/tickets/:id` | Admin, agent | Change status, priority or assignee, with workflow validation |
| POST | `/api/tickets/:id/comments` | Signed in | Add a comment or an internal note |
| GET | `/api/assets` | Signed in | List assets. Filters: `status`, `category`, `search` |
| POST | `/api/assets` | Admin, agent | Register a new asset |
| PATCH | `/api/assets/:id` | Admin, agent | Update an asset |
| GET | `/api/users` | Admin, agent | List staff who can be assigned tickets |
| GET | `/api/kb` | Signed in | List knowledge base articles. Filters: `search`, `category` |
| GET | `/api/kb/:id` | Signed in | Read one article |

Ticket categories are `hardware`, `network`, `software`, `email`, `telephony`, `security` and `facilities`. Ticket statuses move through `open`, `in_progress`, `on_hold`, `resolved` and `closed`. A resolved or closed ticket can be reopened to `open`.

## SLA policy

Each priority carries a target resolution time, counted from when the ticket is created. The API returns the deadline and a breach flag with every ticket, and the demo shows a live countdown.

| Priority | Target resolution | Typical example |
| --- | --- | --- |
| Critical | 4 hours | Warehouse Wi-Fi down, dispatch cannot sync |
| High | 8 hours | Finance printer jamming on report day |
| Medium | 24 hours | Outlook keeps asking for a password |
| Low | 72 hours | New monitor request for a spare desk |

## Screenshots

Screenshots are still to be added. Planned shots:

* Sign in screen with the three demo roles
* Dashboard with SLA warnings
* Ticket queue with filters open
* Ticket detail with comments
* Asset register
* Reports view

When they are ready they will live in a `screenshots` folder and be linked from this section.

## Deployment on a Linux server

The backend runs well on a small Linux server or VPS with PostgreSQL on the same machine. The outline below uses systemd to keep the API running and nginx as a reverse proxy in front of it.

1. Install Node.js and PostgreSQL, create the database, and load `backend/schema.sql` as in the quick start.
2. Copy the project to the server, run `npm install` inside `backend`, and create `backend/.env` with production values. Keep the file readable only by the service user.
3. Add a systemd unit at `/etc/systemd/system/supportdesk.service`:

```ini
[Unit]
Description=SupportDesk API
After=network.target postgresql.service

[Service]
Type=simple
User=supportdesk
WorkingDirectory=/srv/supportdesk/backend
EnvironmentFile=/srv/supportdesk/backend/.env
ExecStart=/usr/bin/node src/server.js
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

4. Enable and start it:

```bash
sudo systemctl daemon-reload
sudo systemctl enable supportdesk
sudo systemctl start supportdesk
sudo systemctl status supportdesk
```

5. Put nginx in front of the API so it is reachable on the standard web ports:

```nginx
server {
    listen 80;
    server_name helpdesk.example.co.ke;

    location / {
        proxy_pass http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

6. Add HTTPS with a free certificate, for example through Certbot, and point your DNS record at the server. The static frontend can be served by the same nginx site or kept on GitHub Pages.

## Mobile companion roadmap

A React Native and Expo companion app is planned, sharing this API. Stephen builds mobile apps with React Native, Expo and TypeScript, so the helpdesk should be reachable from the corridor, not only from a desk.

Planned screens:

* Login, with the token kept in secure storage on the device
* Dashboard, with open tickets, SLA warnings and quick actions
* My Tickets, the queue filtered for the signed in person
* Ticket Detail, with comments, status changes and assignment
* New Ticket, with photo attachment from the camera for hardware faults
* Assets, with QR code scanning to pull up a device record on the spot
* Knowledge Base, searchable help articles for common fixes
* Notifications, with push alerts for new assignments and SLA warnings
* Profile and settings

## Roadmap

* Wire the web frontend to the backend API, keeping the localStorage demo as an offline showcase
* Email and push notifications when tickets are assigned, updated or close to breaching SLA
* File attachments on tickets, starting with photos of faulty hardware
* Admin screens for managing users, departments and knowledge base articles
* CSV export for reports, plus a monthly summary for management
* Business hours aware SLA clocks, so weekends and public holidays pause the countdown
* The React Native and Expo mobile companion described above

## Project structure

```text
index.html              Frontend demo, runs standalone in the browser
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

Built by Stephen Kimanzi, a React Native developer and IT support practitioner based in Thika, Kenya. SupportDesk draws on both sides of that work: the daily reality of an office helpdesk, and the mobile and web tools that make it easier to run.

GitHub: [ibeStephen](https://github.com/ibeStephen)

## License

MIT. See [LICENSE](LICENSE) for details.
