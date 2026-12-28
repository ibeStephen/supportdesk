# SupportDesk: Portfolio Copy

Ready to paste into Stephen Kimanzi's portfolio. Status wording is honest: the frontend demo is live ready as a single static file, and a backend is included in the project for the full version.

## Project card

**Title:** SupportDesk

**One liner:** A working IT helpdesk with live SLA tracking, an asset register, a knowledge base and reports, built from four years of real support experience.

**Description:**
SupportDesk is a full IT helpdesk system for a fictional Kenyan company, Savanna Logistics in Thika and Nairobi. Sign in as Admin, Agent or Requester with one click and the whole interface changes with your role: requesters follow only their own tickets, while IT staff work the full queue. Tickets carry live SLA countdowns by priority (Critical 4 hours, High 8, Medium 24, Low 72) with clear breach badges, comments, assignment and status workflows. Around the queue sit an asset register with warranty expiry alerts, a searchable knowledge base with helpful votes, reports covering category, status, department, SLA compliance and agent workload, a full activity log, and notifications for breaches, assignments and comments. Every number on the dashboard is computed from the data, and everything you change persists in the browser with a one click demo reset.

**Tech pills:** HTML5 · CSS3 · Vanilla JavaScript · LocalStorage · SVG Charts · Responsive UI · Accessibility · Backend included (full version)

**Status:** Demo live ready (single file, GitHub Pages friendly). Backend included in the project. Sample data is fictional and clearly labelled in the app.

**Links to fill in:** Live demo: https://ibestephen.github.io/supportdesk/ (once GitHub Pages is enabled and the repo is public) · Source: https://github.com/ibeStephen/supportdesk

## Case study blurb

Most portfolio helpdesks are screenshots. SupportDesk is the real workflow, running.

I spent four years in IT support, so I built the tool I always wanted on the desk: one place where a printer jam in Finance, a Wi-Fi outage in the Warehouse and a swollen laptop battery all land in the same queue, each with an SLA clock ticking from the moment it is raised. Priority decides the target, the badge turns red the second a ticket breaches, and the dashboard always shows the honest state of the queue: open, in progress, resolved today, breached, and average resolution time, all computed live from the ticket data rather than hard coded for show.

Role based access is the heart of the demo. An Admin sees everything, an Agent works the queue, and a Requester sees only their own tickets and cannot reassign or reprioritise them, exactly as a real service desk should behave. The asset register tracks tags, serials, assignments and warranty expiry, flagging anything expiring within 30 days before it becomes a surprise. The knowledge base answers the repeat questions (Wi-Fi, password resets, printer jams, VPN) with a helpful vote on each article. Reports turn the queue into decisions: volume by category and department, status mix, SLA compliance percentage and agent workload, drawn with CSS bars and an SVG donut, no chart library needed. Every create, comment, status change and asset edit lands in the activity log with actor and time, and the notification bell surfaces breaches, assignments and comments as they happen.

The frontend is a single self contained HTML file with inline CSS and JavaScript, so it deploys anywhere static hosting works, including GitHub Pages, with no build step. Data is seeded relative to the current time, so SLA states are always live whenever you open it, then persisted to localStorage so your changes survive a refresh. A backend is included in the project for the full multi user version. The company, people and devices are fictional Kenyan workplace data, labelled as demo data in the app itself.

What it shows: product thinking from real support work, role aware UI design, state management and persistence without a framework, data visualisation from scratch, and accessible responsive design that works on a phone in the warehouse as well as a desktop in IT.

## Copilot intent addition

Add this intent to the portfolio Copilot so visitors asking about helpdesk, IT support or SupportDesk get a grounded answer.

```js
{
  intent: "supportdesk",
  keywords: [
    "supportdesk", "helpdesk", "help desk", "it support", "ticketing",
    "tickets", "sla", "asset register", "assets", "knowledge base",
    "service desk", "support system", "itil"
  ],
  answer: "SupportDesk is Stephen's flagship IT helpdesk project, built from his four years of IT support experience. It is a working system, not a mockup: sign in as Admin, Agent or Requester and the interface changes with your role. Tickets have live SLA countdowns by priority with breach badges, comments and assignment workflows. There is also an asset register with warranty expiry alerts, a searchable knowledge base, reports on category, status, department, SLA compliance and agent workload, an activity log and notifications. The demo runs as a single static file with fictional Kenyan workplace data saved in your browser, and a backend is included in the project for the full version. Try the live demo and raise a ticket as the Requester, then switch to Agent to resolve it."
}
```

Suggested follow up chips: "Open the SupportDesk demo", "What else has Stephen built?", "How do I contact Stephen?"
