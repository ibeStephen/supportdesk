# SupportDesk Pro: Portfolio Copy

Ready to paste into Stephen Kimanzi's portfolio. Status wording is honest: the frontend demo is a single static file, the multi channel inbox in the demo is simulated with sample data, and a backend API plus channel setup guides are included in the project for the full version.

## Project card

**Title:** SupportDesk Pro

**One liner:** A working helpdesk with live SLA tracking, an asset register, a knowledge base, reports and a simulated WhatsApp, Messenger, Instagram, Telegram and email inbox, built from four years of real support experience.

**Description:**
SupportDesk Pro is a full helpdesk system for a fictional Kenyan company, Savanna Logistics in Thika and Nairobi. Sign in as Admin, Agent or Requester with one click and the whole interface changes with your role: requesters follow only their own tickets, while support staff work the full queue. Tickets carry live SLA countdowns by priority (Critical 4 hours, High 8, Medium 24, Low 72) with clear breach badges, comments, assignment and status workflows. Around the queue sit an asset register with warranty expiry alerts, a searchable knowledge base with helpful votes, reports covering category, status, department, SLA compliance and agent workload, a full activity log, and notifications for breaches, assignments and comments. The Pro inbox shows how WhatsApp, Messenger, Instagram, Telegram and email conversations would sit beside the ticket queue, using simulated conversations that are clearly labelled as demo data. Every number on the dashboard is computed from the data, and everything you change persists in the browser with a one click demo reset.

**Tech pills:** HTML5 · CSS3 · Vanilla JavaScript · LocalStorage · SVG Charts · Responsive UI · Accessibility · Node.js and Express API · PostgreSQL · JWT Auth

**Status:** Demo live ready (single file, GitHub Pages friendly). Channel inbox simulated in the demo, with real provider setup guides in the repository docs. Backend API included in the project. Sample data is fictional and clearly labelled in the app.

**Links to fill in:** Live demo: https://ibestephen.github.io/supportdesk/ (once GitHub Pages is enabled and the repo is public) · Source: https://github.com/ibeStephen/supportdesk · Update both links if the repository is renamed for SupportDesk Pro.

## Case study blurb

Most portfolio helpdesks are screenshots. SupportDesk Pro is the real workflow, running.

I spent four years in IT support, so I built the tool I always wanted on the desk: one place where a printer jam in Finance, a Wi-Fi outage in the Warehouse and a swollen laptop battery all land in the same queue, each with an SLA clock ticking from the moment it is raised. Priority decides the target, the badge turns red the second a ticket breaches, and the dashboard always shows the honest state of the queue: open, in progress, resolved today, breached, and average resolution time, all computed live from the ticket data rather than hard coded for show.

Role based access is the heart of the demo. An Admin sees everything, an Agent works the queue, and a Requester sees only their own tickets and cannot reassign or reprioritise them, exactly as a real service desk should behave. The asset register tracks tags, serials, assignments and warranty expiry, flagging anything expiring within 30 days before it becomes a surprise. The knowledge base answers the repeat questions (Wi-Fi, password resets, printer jams, VPN) with a helpful vote on each article. Reports turn the queue into decisions: volume by category and department, status mix, SLA compliance percentage and agent workload, drawn with CSS bars and an SVG donut, no chart library needed. Every create, comment, status change and asset edit lands in the activity log with actor and time, and the notification bell surfaces breaches, assignments and comments as they happen.

The Pro inbox tackles the other half of modern support: customers do not raise tidy tickets, they send a WhatsApp message, an Instagram DM or an email and expect an answer where they wrote. The demo shows those five channels, WhatsApp, Messenger, Instagram, Telegram and email, in one inbox beside the queue, with simulated conversations so the workflow can be judged without connecting a real business number. I am clear about that boundary in the app and the README. The repository then goes further, with setup guides for the WhatsApp Cloud API, Messenger and Instagram webhooks, a Telegram bot and email piping, a security guide covering the Kenya Data Protection Act, POPIA and GDPR, and an API reference that specifies the webhook payloads for building the live adapters.

The frontend is a single self contained HTML file with inline CSS and JavaScript, so it deploys anywhere static hosting works, including GitHub Pages, with no build step. Data is seeded relative to the current time, so SLA states are always live whenever you open it, then persisted to localStorage so your changes survive a refresh. Behind the demo sits a real backend in the same repository: Node.js and Express with PostgreSQL, JWT login, bcrypt password hashing, role checks enforced on the server, internal notes hidden from requesters, and unit tested ticket workflow and SLA logic. Deployment is documented for a Linux server with systemd and nginx, and for Docker. The company, people, devices and conversations are fictional Kenyan workplace data, labelled as demo data in the app itself.

What it shows: product thinking from real support work, role aware UI design, state management and persistence without a framework, data visualisation from scratch, accessible responsive design that works on a phone in the warehouse as well as a desktop in IT, plus the backend, security and integration planning needed to take a demo toward production honestly.

## Copilot intent addition

Add this intent to the portfolio Copilot so visitors asking about helpdesk, IT support or SupportDesk Pro get a grounded answer.

```js
{
  intent: "supportdesk",
  keywords: [
    "supportdesk", "supportdesk pro", "helpdesk", "help desk", "it support",
    "ticketing", "tickets", "sla", "asset register", "assets",
    "knowledge base", "service desk", "support system", "itil",
    "whatsapp support", "omnichannel", "shared inbox"
  ],
  answer: "SupportDesk Pro is Stephen's flagship helpdesk project, built from his four years of IT support experience. It is a working system, not a mockup: sign in as Admin, Agent or Requester and the interface changes with your role. Tickets have live SLA countdowns by priority with breach badges, comments and assignment workflows. There is also an asset register with warranty expiry alerts, a searchable knowledge base, reports on category, status, department, SLA compliance and agent workload, an activity log and notifications. The Pro inbox shows WhatsApp, Messenger, Instagram, Telegram and email conversations in one place using simulated demo data, and the repository includes setup guides for connecting the real providers. The demo runs as a single static file with fictional Kenyan workplace data saved in your browser, and a Node.js, Express and PostgreSQL backend is included in the project for the full version. Try the live demo and raise a ticket as the Requester, then switch to Agent to resolve it."
}
```

Suggested follow up chips: "Open the SupportDesk Pro demo", "What else has Stephen built?", "How do I contact Stephen?"
