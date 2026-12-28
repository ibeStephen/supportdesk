# Security and privacy

SupportDesk Pro handles the kind of data people share when something has gone wrong: names, phone numbers, email addresses, device details, screenshots and sometimes passwords people should never have sent. This document sets out how the system protects that data, what the current code already does, what must be added before a public production launch, and how the main privacy laws that affect a Kenyan support operation apply.

This is practical guidance for running the project, not legal advice. Before processing real customer data at scale, have your privacy notice, contracts and retention periods reviewed by a qualified professional in the countries you serve.

## Current state, honestly

Controls already in the code in this repository:

* Passwords are hashed with bcrypt and never stored or returned in plain text
* Login returns the same error whether the email exists or the password is wrong, so the endpoint does not reveal which accounts exist
* API access uses signed JWTs that expire after 8 hours, checked on every protected route
* Role checks separate `admin`, `agent` and `requester`, and requesters are restricted to their own tickets on the server, not only in the interface
* Internal notes are filtered out of requester responses
* SQL is parameterised, ticket input is validated for length and allowed values, and JSON bodies are size limited
* Error responses do not include stack traces
* Secrets are read from environment variables, and the real `.env` file is not committed
* Demo people are fictional, and seeded backend password hashes are placeholders that cannot be used to log in

Gaps to close before real customers rely on the system:

* The demo in `index.html` has one click sign in and stores data in localStorage. That is fine for a showcase and must never hold real customer data.
* CORS is currently open in the API. Restrict it to your own frontend origins in production.
* There is no rate limiting or account lockout on login yet. Add both, plus alerting on repeated failures.
* There are no refresh tokens, password reset flow, email verification or multi factor authentication yet.
* Channel webhook receivers are not built yet, so the webhook controls below are requirements for that work, not a description of running code.
* File attachments, when added, need type checks, size limits, malware scanning and private storage.
* Security headers, a content security policy and centralised audit log review should be added at the nginx or application layer.

## Authentication and authorisation

### Accounts and passwords

* Give every agent and admin their own named account. Shared logins destroy the value of the activity log.
* Require long passwords, at least 12 characters, and screen new passwords against known breached password lists where practical.
* Keep bcrypt hashing with a sensible cost factor, and rehash on login if the cost factor is raised later.
* Replace all seeded placeholder hashes before first use, delete or disable demo accounts in production, and never reuse a demo password anywhere.
* Add multi factor authentication for admin and agent accounts before handling customer data, ideally with an authenticator app or hardware key.
* Remove or disable accounts the same day a staff member leaves, and review admin access monthly.

### Tokens and sessions

* The API issues a JWT valid for 8 hours. Keep `JWT_SECRET` long, random and unique per environment. Rotating it invalidates every token, which is the correct emergency response if it leaks.
* Send tokens only over HTTPS, in the `Authorization` header. Never put a token in a URL, where it will end up in logs and browser history.
* If a browser frontend is wired to the API, prefer secure, httpOnly, SameSite cookies or a short lived access token with a rotating refresh token over long lived tokens in localStorage, which any script injection can read.
* Log out should clear the token on the client. For high risk events such as a lost device, rotate the secret or maintain a token denylist until expiry.

### Roles

| Role | Can do | Cannot do |
| --- | --- | --- |
| Admin | Everything an agent can, plus user and system administration as those screens are built | Nothing by design, so keep admin numbers small |
| Agent | Work the full queue, assign and reprioritise tickets, write internal notes, manage assets | Administer users or system settings |
| Requester | Create tickets, comment on and follow their own tickets, read the knowledge base | See other people tickets, internal notes, or change status, priority or assignee |

Authorisation is checked on the server for every request. Hiding a button in the interface is presentation, not security. When channel adapters arrive, apply the same rule to conversations: an agent sees the inbox, a customer only ever sees their own thread through the channel they wrote on.

## Webhook security

Inbound webhooks are public URLs that create tickets, so they are an attractive target. Every receiver described in [CHANNELS.md](CHANNELS.md) must follow these rules:

1. **Verify the signature on the raw body.** Meta signs WhatsApp, Messenger and Instagram webhooks with the app secret in the `X-Hub-Signature-256` header. Compute an HMAC SHA256 over the exact raw request bytes and compare in constant time. Parsing and re serialising JSON before checking will break the signature and tempt you to skip the check.
2. **Check shared secrets where the provider offers them.** Telegram can send a secret token header you choose when registering the webhook. Email inbound services offer signing or a secret header. Reject mismatches with HTTP 401 or 403 and log the attempt.
3. **Use a verify token you invent.** The Meta subscription handshake echoes a challenge only when the token matches yours. Generate it randomly, store it in the environment, and do not reuse it as any other secret.
4. **Deduplicate and make processing idempotent.** Providers retry. A unique index on the provider message ID turns a retry into a harmless no op.
5. **Validate shape and size.** Reject oversized bodies, unexpected content types and missing required fields before writing anything.
6. **Acknowledge quickly, work in the background.** Store or queue the event, return 200, then create tickets and download media. Slow handlers cause retries, timeouts and duplicates.
7. **Never trust identity fields beyond the channel.** A WhatsApp number proves control of that number, not a person name. A Messenger page scoped ID identifies a Page conversation, not a Facebook profile. Link a conversation to a customer record only on evidence the customer provides.
8. **Rate limit and alert.** Cap requests per source, and alert a human when signature failures spike, because that usually means an attack or a rotated secret that was not updated.
9. **Keep outbound webhooks signed too.** If SupportDesk Pro later notifies other systems about ticket events, sign the payload with a per subscriber secret, include a timestamp and event ID, and document replay protection as in [API.md](API.md).

## Secrets and configuration

* Store `DATABASE_URL`, `JWT_SECRET`, provider tokens and SMTP credentials in environment variables or a managed secret store. Never commit them, paste them into tickets, or ship them in frontend code.
* Keep production `.env` files readable only by the service account, for example `chmod 600`, and keep them out of Docker images. Pass secrets to containers at run time.
* Use different secrets for development, staging and production, so a leaked test token cannot reach live data.
* Rotate provider tokens on a schedule and immediately when a staff member with access leaves or a token appears in a log, screenshot or commit. Meta system user tokens, Telegram bot tokens and email credentials can all be revoked and reissued.
* Give database accounts least privilege. The API account needs the application tables, not superuser rights, and backups should use a separate account where practical.

## Transport and platform hardening

* Serve everything over HTTPS with a valid certificate, redirect HTTP to HTTPS, and enable HSTS once you are confident in the setup. Webhook providers require valid HTTPS anyway.
* Bind the API to localhost or a private network behind nginx or a load balancer, as shown in the README deployment section. PostgreSQL should never listen on the public internet.
* Keep Node.js, PostgreSQL, nginx and the operating system patched. Subscribe to security announcements for the stack you run.
* Add security headers at the proxy, including a content security policy for the web interface, `X-Content-Type-Options: nosniff` and frame protection.
* Restrict CORS to your real frontend origins, and keep request body limits small.
* Run the service as a dedicated non root user, with systemd hardening such as `NoNewPrivileges` and `PrivateTmp`, or the equivalent container settings.
* Protect admin access to the server with key based SSH, no password login, a firewall that only opens needed ports, and fail2ban or an equivalent where appropriate.

## Privacy law: Kenya DPA, POPIA and GDPR

A support desk based in Kenya, serving Kenyan customers, with possible customers or partners in South Africa and Europe, can fall under three regimes at once. The duties overlap heavily, so one good privacy practice usually satisfies all three.

| Law | Where it bites | Core ideas for SupportDesk Pro |
| --- | --- | --- |
| Kenya Data Protection Act, 2019 | Processing personal data in Kenya, overseen by the Office of the Data Protection Commissioner | Register as a data controller or processor where required, process lawfully and minimally, respect data subject rights, secure the data, and report qualifying breaches to the Commissioner within 72 hours of becoming aware |
| POPIA, South Africa | Processing personal information of people in South Africa, overseen by the Information Regulator | Appoint an Information Officer, process for a specific lawful purpose, keep records, secure the information, respect access and correction rights, and notify the Regulator and affected people of a compromise as soon as reasonably possible |
| GDPR, European Union and UK equivalent | Offering services to or monitoring people in Europe, even from Kenya | Identify a lawful basis for each purpose, honour rights including access, erasure and portability, keep records of processing, use processors under contract, assess high risk processing, and report qualifying breaches to a supervisory authority within 72 hours |

Practical steps that cover all three:

* **Know your role.** For your own customers you are usually the controller, called the responsible party under POPIA. If you run SupportDesk Pro for another business, you may be their processor or operator, and you need a written agreement that limits use of their customer data to their instructions.
* **Collect the minimum.** A ticket needs a way to reply, a description and enough context to fix the problem. It rarely needs an ID number, date of birth or payment details. Train agents to stop customers sending secrets, and redact them if they arrive.
* **State the purpose.** Publish a plain language privacy notice naming the channels you use, what you collect, why, who receives it, including Meta, Telegram and your email and hosting providers, how long you keep it, and how to exercise rights.
* **Get consent where it is the basis.** WhatsApp marketing and proactive templates need opt in. Support replies about a ticket the customer raised usually rest on contract or legitimate interests, but record the basis you rely on rather than assuming.
* **Honour rights.** Be able to find, export, correct and delete a person records across tickets, conversations, messages and attachments. Build the search by email, phone number and channel ID before someone asks, and answer within the deadlines each law sets.
* **Control cross border transfers.** Meta, Telegram, cloud hosts and email providers may process data outside Kenya, South Africa or Europe. Record where data goes, use the transfer mechanisms and contracts each law requires, and prefer providers and regions you can explain to a customer.
* **Sign processor terms.** Hosting, email, backup and analytics providers that touch ticket data should be under data processing terms, with security duties and breach notification to you.
* **Assess before you launch.** A short data protection impact assessment for the channel inbox, covering what could go wrong and how you prevent it, is expected under GDPR for higher risk processing and is good evidence of care under the other two laws.
* **Train the team.** Most support desk privacy failures are human: a screenshot shared in the wrong chat, a ticket discussed with the wrong customer, an export left on a laptop. Short, regular training beats a long policy nobody reads.

## Data retention and deletion

Keep support data only as long as it has a purpose. The periods below are a sensible starting point for a small operation. Adjust them to your contracts and legal duties, then enforce them with a scheduled job, not good intentions.

| Data | Suggested retention | Notes |
| --- | --- | --- |
| Closed tickets and comments | 24 months after closure | Supports warranty questions, repeat fault analysis and reporting. Anonymise sooner if the content is sensitive |
| Channel conversations and messages | 24 months after last activity, aligned with the linked ticket | Delete the conversation with the ticket so copies do not linger |
| Attachments and media | With the ticket, reviewed at closure | Screenshots often contain personal data. Delete large or sensitive files at closure where the record allows |
| Asset register | Life of the asset plus 12 months | Serial numbers and assignment history support audits and disposal |
| Activity and audit logs | 12 to 24 months | Long enough to investigate misuse, short enough to limit exposure |
| Application and webhook logs | 30 to 90 days | Avoid logging message bodies and tokens, so logs stay low risk |
| Backups | 30 days of daily backups, plus monthly archives if needed | Deletion from live data reaches backups as they expire. Say so in the privacy notice |
| Demo data | Browser localStorage only | Fictional data, cleared by the demo reset or by clearing site data |

Deletion means deletion, including attachments and search indexes, with backups expiring on their normal cycle. Where a record must be kept for tax, contract or legal reasons, restrict access, record the reason, and delete it when that reason ends. Anonymising a ticket for statistics, by removing names, contact details and message bodies while keeping category, priority and timings, is often better than keeping the full thread forever.

## Backups and recovery

A helpdesk that loses its ticket history loses customer trust with it. Back up PostgreSQL, attachments and configuration, and prove restores work.

* **Logical backups.** Run a scheduled `pg_dump` in custom format, for example nightly, and copy it off the server to encrypted object storage. A backup that lives only on the machine it protects is not a backup.

```bash
pg_dump --format=custom --file="supportdesk-$(date +%F).dump" "$DATABASE_URL"
```

* **Point in time recovery.** For a busy production system, enable WAL archiving or use a managed PostgreSQL service with continuous backups, so you can recover to just before a bad migration or deletion, not only to last night.
* **Encrypt and restrict.** Encrypt backup files in transit and at rest, limit who can read them, and keep backup credentials separate from application credentials. A backup contains every customer message, so treat it with the same care as the live database.
* **Follow 3 2 1.** At least three copies, on two kinds of storage, with one copy off site or in a separate cloud account.
* **Test restores.** Restore into a scratch database at least quarterly, run the health check and a few queries, and record how long it took. An untested backup is a hope, not a plan.
* **Back up the rest.** Attachment storage, nginx and systemd configuration, environment variable names and where secrets are stored, and the channel provider settings. Secrets themselves belong in the secret manager, with its own recovery process.
* **Know your targets.** Decide in advance how much data loss and downtime you can accept, often called RPO and RTO, and choose backup frequency to match. Nightly dumps mean up to a day of tickets at risk.

Example restore into a fresh database:

```bash
createdb supportdesk_restore
pg_restore --dbname=supportdesk_restore --clean --if-exists supportdesk-2026-12-28.dump
```

## Incident response

1. **Contain.** Revoke leaked tokens, rotate `JWT_SECRET` if needed, disable compromised accounts, and take the affected channel or endpoint offline if abuse is ongoing.
2. **Assess.** Use activity logs, webhook logs and provider dashboards to work out what data was accessed, whose it was, and whether it is still exposed.
3. **Notify on the legal clocks.** Kenya DPA and GDPR breaches that meet the threshold are reported to the regulator within 72 hours of becoming aware. POPIA compromises are notified to the Information Regulator and affected people as soon as reasonably possible. If you process data for another business, notify them immediately under your contract so they can meet their own deadlines.
4. **Tell affected people plainly.** What happened, what data was involved, what you have done, and what they should do, such as watching for phishing that references their ticket.
5. **Fix and record.** Patch the cause, add the missing control, and write a short post incident review while memories are fresh. Keep the record, regulators may ask for it.

## Security checklist before go live

* Demo accounts removed, placeholder hashes replaced, strong unique passwords and multi factor authentication for staff
* HTTPS everywhere, HSTS on, PostgreSQL and the API port not exposed publicly
* CORS restricted, rate limiting on login and webhooks, security headers set
* Webhook signatures verified on the raw body, deduplication on provider message IDs, alerting on failures
* Secrets in a manager or restricted environment files, rotation dates recorded
* Privacy notice published, lawful basis and retention periods documented, rights request process tested
* Processor agreements in place for hosting, email, backup and channel providers
* Backups running off site, encrypted, with a timed restore test completed
* Staff trained on handling customer data, screenshots and secrets customers should not send
* Incident response contacts and regulator notification steps written down where the on call person can find them at 2am
