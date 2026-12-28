# Channel setup guides

This guide explains how to connect real messaging channels to SupportDesk Pro: WhatsApp Cloud API, Facebook Messenger, Instagram Direct, a Telegram bot, and email.

## Read this first: what exists today

The SupportDesk Pro demo inbox is **simulated**. The conversations in the demo are sample data in the browser. They do not come from Meta, Telegram or a mail server, and replying in the demo does not send anything to a customer.

The backend includes webhook receiver routes for WhatsApp, Messenger/Instagram, Telegram and email with signature verification and idempotency. Outbound sending to providers activates once you add provider credentials. This document is the setup guide for connecting each channel. Test in a sandbox or with test accounts before touching a live customer number or page.

## The common pattern for every channel

All five channels should land in the same internal model, so agents learn one workflow:

| Concept | Meaning |
| --- | --- |
| Contact | The customer or staff member, identified per channel, for example a WhatsApp phone number, a Messenger page scoped ID, a Telegram chat ID or an email address |
| Conversation | One thread with a contact on one channel, with unread state and last message time |
| Message | One inbound or outbound item, stored with the provider message ID for deduplication |
| Ticket | The tracked unit of work, optionally linked to a conversation, with priority, assignee and SLA clock |
| Internal note | Agent only text that is never sent to the channel |

Rules that apply to every adapter:

1. **Verify first, parse second.** Check the provider signature or secret token on the raw request body before trusting any field. See [SECURITY.md](SECURITY.md).
2. **Answer fast, process after.** Return HTTP 200 as soon as the event is safely stored or queued. Providers retry slow or failed webhooks, and retries must not create duplicate tickets.
3. **Deduplicate on the provider message ID.** Store it in a unique column. If the same ID arrives again, acknowledge it and do nothing else.
4. **Never put provider tokens in the frontend.** Tokens live in server environment variables or a secret manager. The browser only talks to your own API.
5. **Respect the messaging window and consent.** WhatsApp and Messenger restrict free form replies outside a 24 hour window after the last customer message. Outside the window, use an approved template or wait for the customer to write again. Only message people who have opted in where the provider requires it.
6. **Keep an audit trail.** Log the channel, provider message ID, ticket ID and outcome for each event, without logging full message bodies or tokens in plain text logs.
7. **Plan for media.** Customers send photos of broken hardware. Download media promptly because provider media links expire, store it in your own object storage, scan it, and link it to the ticket.

Suggested environment variables, to be read only by the backend:

```bash
# Public base URL of the API, used to register webhooks
PUBLIC_BASE_URL=https://helpdesk.example.co.ke

# WhatsApp Cloud API
WHATSAPP_PHONE_NUMBER_ID=
WHATSAPP_BUSINESS_ACCOUNT_ID=
WHATSAPP_ACCESS_TOKEN=
WHATSAPP_VERIFY_TOKEN=
META_APP_SECRET=

# Messenger and Instagram, same Meta app in most setups
MESSENGER_PAGE_ACCESS_TOKEN=
INSTAGRAM_ACCESS_TOKEN=
META_WEBHOOK_VERIFY_TOKEN=

# Telegram
TELEGRAM_BOT_TOKEN=
TELEGRAM_WEBHOOK_SECRET=

# Email
EMAIL_INBOUND_SECRET=
SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASSWORD=
SUPPORT_EMAIL=support@example.co.ke
```

Generate verify tokens and webhook secrets yourself with a password generator or `openssl rand -hex 32`. They are values you invent and then paste into the provider console, not values the provider gives you, except where noted.

## WhatsApp Cloud API

WhatsApp support is usually the highest value channel for a Kenyan business, and also the one with the strictest rules. Use the official Cloud API through Meta. Do not automate a personal WhatsApp number with unofficial tools, as that risks the number being banned.

### What you need

* A Meta developer account and a Meta app with the WhatsApp product added
* A Meta Business account and a WhatsApp Business Account, often shortened to WABA
* A phone number dedicated to the business that is not already registered on the WhatsApp consumer or Business app, or a number you are willing to migrate
* Business verification in Meta Business Suite before you can raise messaging limits and use a display name at scale
* A public HTTPS endpoint for webhooks

### Steps

1. In Meta for Developers, create an app, add the WhatsApp product, and open the WhatsApp API setup page. Meta gives you a test number, a temporary access token, a phone number ID and a WABA ID for early testing.
2. Send yourself a test message with the temporary token to confirm the basics work. Use a template message for the first contact, because a business cannot open a free form conversation cold.
3. Add your real business number to the WABA, verify it with the code Meta sends, and set the display name customers will see. Keep the number dedicated to the API.
4. Create a system user in Business Settings, assign it to the app and the WABA with the permissions Meta requires for messaging, and generate a long lived access token for that system user. Store it as `WHATSAPP_ACCESS_TOKEN`. Temporary tokens expire quickly and are only for testing.
5. Build the webhook receiver described in [API.md](API.md): a `GET /api/webhooks/whatsapp` handler that echoes `hub.challenge` when `hub.verify_token` matches `WHATSAPP_VERIFY_TOKEN`, and a `POST` handler that verifies the `X-Hub-Signature-256` header with your app secret.
6. In the app dashboard, under WhatsApp configuration, set the callback URL to `https://helpdesk.example.co.ke/api/webhooks/whatsapp`, paste the same verify token, and subscribe to the `messages` webhook field. Meta calls your GET handler immediately to verify.
7. Send a message from your phone to the business number. Your POST handler should receive it, store it once using the WhatsApp message ID, create or reopen a conversation, and create a ticket or attach the message to the open ticket for that contact.
8. Reply from the agent inbox through the Cloud API send message endpoint using the phone number ID. Within 24 hours of the customer message you may send free form text. Outside that window, send an approved template message instead and let the customer reply to reopen the window.
9. Create and submit message templates for common needs, for example ticket received, ticket resolved, and appointment reminder. Templates need Meta approval and a category, and marketing templates have extra consent and cost rules. Utility templates about an existing ticket are usually the right fit for support.
10. Handle delivery status webhooks, sent, delivered, read and failed, and show them on the conversation so agents know whether a reply actually landed.
11. Watch your messaging limit tier and quality rating in WhatsApp Manager. Spam complaints and blocks lower both. Make opt out easy, for example honouring a STOP reply, and never buy contact lists.

### Pitfalls

* A number already active on the WhatsApp app cannot simply be added to the Cloud API. Plan the migration or use a fresh number and tell customers about it.
* Test numbers can only message a small list of verified recipients. That is expected, not a bug.
* Media arrives as a media ID, not a file. Fetch the temporary download URL with your token, then store the file yourself.
* Costs are per conversation or per template message depending on category and country. Budget for it and check current Meta pricing before launch, as rates change.

## Messenger and Instagram

Messenger and Instagram Direct both run through a Meta app and webhooks, so they are covered together. A single app can serve both, with separate access tokens and permissions per surface.

### What you need

* A Facebook Page for the business
* An Instagram professional account, business or creator, linked to that Page, if you want Instagram Direct
* A Meta app with Messenger and, for Instagram, the Instagram messaging product configured
* App Review approval for the messaging permissions before serving the public. Until then, only people with a role on the app or Page can test

### Steps

1. Create or open your Meta app, add the Messenger product, and connect the Facebook Page. Generate a Page access token and store it as `MESSENGER_PAGE_ACCESS_TOKEN`. For production, use a system user token or a long lived Page token rather than a short lived user token.
2. For Instagram, link the Instagram professional account to the Page in Business Settings, add the Instagram product to the app, and obtain the Instagram access token your setup requires. Store it as `INSTAGRAM_ACCESS_TOKEN`.
3. Build one webhook receiver, for example `POST /api/webhooks/meta`, with a `GET` verification handler that echoes `hub.challenge` when `hub.verify_token` matches `META_WEBHOOK_VERIFY_TOKEN`. Verify `X-Hub-Signature-256` on every POST with the app secret.
4. In the app dashboard webhook settings, set the callback URL, subscribe the Page to fields such as `messages`, `messaging_postbacks` and `message_deliveries`, and subscribe the Instagram account to `messages`. Then subscribe the app to the Page itself through the API or dashboard, which is a separate step people often miss.
5. Message the Page from a test account. The webhook gives you a page scoped ID for the sender, often shortened to PSID, not their Facebook profile. Store the PSID as the contact identity for Messenger, and the Instagram scoped ID for Instagram. Do not try to merge them into a real world identity without the customer telling you who they are.
6. Reply through the Send API with the Page token. Standard messaging must stay within 24 hours of the last customer message. Message tags exist for specific non promotional cases, and using them outside their allowed purpose can get the Page restricted, so read the current policy before relying on a tag.
7. Add a Get Started button, a simple persistent menu and ice breaker questions if they help, for example Track my ticket or Talk to support. Handle the resulting postback payloads in the same webhook.
8. Submit the app for App Review with a clear screencast showing an agent receiving and answering a message, and complete any business verification Meta asks for. Review is the long pole in the schedule, so start it early.
9. Keep Page and Instagram admin access tight. Anyone with full control of the Page can affect messaging, so review roles when staff leave.

### Pitfalls

* Instagram messaging only works for professional accounts connected correctly, and some features differ from Messenger. Test both surfaces separately.
* A webhook can deliver echoes of messages your own Page sent. Check the `is_echo` flag and do not create tickets from your own replies.
* Attachments arrive as URLs that can expire. Download and store what you need for the ticket record.
* Automated replies must still offer a path to a human. A bot that traps a frustrated customer is worse than no bot.

## Telegram bot

Telegram is the fastest channel to prototype because a bot can be created in minutes and the Bot API is simple. It suits internal IT support and tech comfortable customers well.

### What you need

* A Telegram account
* A bot created through BotFather, which gives you the bot token
* A public HTTPS endpoint if you use webhooks, which you should in production

### Steps

1. Open a chat with BotFather, run `/newbot`, choose a display name and a username ending in `bot`, and copy the token into `TELEGRAM_BOT_TOKEN`. Treat the token like a password. Anyone holding it controls the bot. If it leaks, revoke it in BotFather and issue a new one.
2. Set the bot description, about text and command list in BotFather, for example `/start`, `/newticket`, `/status` and `/help`. Clear commands reduce free text confusion.
3. Build `POST /api/webhooks/telegram`. When registering the webhook, pass a `secret_token` value you generate, store it as `TELEGRAM_WEBHOOK_SECRET`, and reject any request whose `X-Telegram-Bot-Api-Secret-Token` header does not match.
4. Register the webhook with the Bot API `setWebhook` method, pointing at `https://helpdesk.example.co.ke/api/webhooks/telegram`, and limit `allowed_updates` to the update types you handle, usually `message` and `callback_query`. Confirm with `getWebhookInfo` that Telegram sees no errors.
5. On `/start`, greet the user, explain what the bot can do, and ask for the details you need. Store the Telegram chat ID and user ID as the contact identity. A username is optional and can change, so do not use it as the primary key.
6. Turn each support message into a conversation and ticket, reply with the ticket reference, and let `/status` report the state of the open ticket. Inline keyboard buttons work well for choices such as category or priority, and arrive as callback queries that must be answered.
7. Send agent replies with the `sendMessage` method to the stored chat ID. Respect Telegram rate limits, handle the user blocking the bot as a normal outcome, and download photos or documents through the `getFile` flow into your own storage.
8. If the bot is added to a group, decide on purpose whether it should respond there. By default bots in groups only see commands and replies unless privacy mode is changed in BotFather. For support, one to one chats are usually cleaner and more private.

### Pitfalls

* Long polling and webhooks cannot run at the same time for one bot. Pick webhooks in production and polling only for local experiments, or use a tunnel for local webhook testing.
* Group chats expose customer problems to everyone in the group. Keep personal support in direct messages.
* Bot tokens in screenshots and git history are a classic leak. Rotate immediately if one is exposed.

## Email piping and inbound email

Email is the channel every customer already has. There are three common ways to turn mail into tickets. Pick based on volume and how much infrastructure you want to run.

### Option A: inbound parse service, recommended for most teams

Providers such as Mailgun, SendGrid, Postmark and Amazon SES can receive mail for your domain and POST each message to your webhook as structured data, including parsed text, headers and attachment links or parts.

1. Choose a subdomain for support mail, for example `support.example.co.ke`, or use your main domain with a dedicated address such as `support@example.co.ke`. Follow the provider instructions to add the MX records they give you. Do not change MX records for a domain that already receives company mail without planning, or you will break existing inboxes.
2. Add the SPF, DKIM and DMARC records the provider and your sending setup require, so replies from your system are trusted and do not land in spam.
3. Point the provider inbound route at `POST /api/webhooks/email` and protect it with the provider signature scheme or a shared secret header stored as `EMAIL_INBOUND_SECRET`. Verify it on every request.
4. Parse the sender, subject, plain text body and headers. Strip quoted history and signatures as best you can, but keep the original message stored for the record.
5. Thread replies correctly. Put the ticket reference in the subject of outbound mail, for example `[SD-1042]`, and also use `Message-ID`, `In-Reply-To` and `References` headers. A plus address such as `support+1042@example.co.ke` is a useful extra signal where the provider supports it.
6. Send agent replies through your SMTP or transactional mail provider from the support address, with the ticket reference in the subject, so the customer reply threads back into the same ticket.

### Option B: mailbox polling with IMAP

If volume is low, a scheduled job can poll a real mailbox over IMAP, create tickets from new mail, and mark messages as processed.

1. Create a dedicated mailbox, for example `support@example.co.ke`, and an app password or OAuth credential for the job. Never use a personal mailbox or a shared human password.
2. Poll every minute or two, fetch unseen messages, and record each `Message-ID` so a message is never processed twice.
3. Move processed mail to a folder such as `Processed`, and failed mail to `Failed` for a human to inspect, instead of deleting anything.
4. Accept the trade offs: replies are slower, threading is more fragile, and the mailbox becomes a system of record you must back up and secure.

### Option C: Postfix piping on your own Linux server

On a self managed mail server, Postfix can pipe mail for an alias into a script. This is the classic helpdesk pattern and gives full control, at the cost of running mail infrastructure well.

1. Create a system user for the helpdesk, for example `supportdesk`, with no login shell.
2. Add an alias that pipes to your ingestion script, for example in `/etc/aliases`:

```text
support: "|/srv/supportdesk/backend/scripts/ingest-email.js"
```

3. Run `newaliases`, reload Postfix, and make sure the script is executable by the mail user, reads the raw message from standard input, parses it, stores it, and exits with status 0 on success. A non zero exit can cause bounces or retries, so queue first and process after.
4. Harden the server: TLS, SPF, DKIM signing for outbound mail, DMARC, spam and virus filtering before the pipe, and rate limits. Running an open or poorly configured mail server can get your domain blocklisted quickly.

### Email rules for every option

* **Prevent mail loops.** Ignore messages with `Auto-Submitted` headers, bulk precedence, or from your own support address and no reply addresses. An auto reply answering an auto reply can flood both systems.
* **Acknowledge once.** Send one confirmation with the ticket reference. Do not send a fresh acknowledgement for every reply in the thread.
* **Scan attachments.** Check file type and size, scan for malware, and store files outside the web root. Customers will send screenshots, and occasionally something harmful, whether by accident or not.
* **Handle bounces.** A bounced reply means the customer never saw your answer. Surface that on the ticket instead of silently marking it resolved.
* **Protect the address.** Publish the support address where customers need it, expect spam, and filter before ticket creation so agents are not working a queue full of junk.

## Testing each channel

Work through this list in a test environment before any customer sees the channel:

* Send an inbound message and confirm exactly one conversation and one ticket are created
* Send the same webhook again, or let the provider retry, and confirm no duplicate appears
* Send a message with a photo or attachment and confirm it is stored and visible to the agent
* Reply as the agent and confirm the customer receives it on the right channel
* Reply outside the WhatsApp or Messenger 24 hour window and confirm the system offers a template or blocks the free form send with a clear message
* Send a webhook with a bad signature and confirm it is rejected and logged
* Check that internal notes are never delivered to the channel
* Check that a requester cannot see another customer conversation by guessing an ID
* Stop the API, send a message, restart, and confirm the provider retry is handled cleanly
* Confirm tokens and message bodies do not appear in plain text application logs

## Go live checklist

* Business verification and app review approved where the provider requires them
* Production tokens issued to a system user or service account, stored in a secret manager, with a rotation date in the calendar
* Webhooks on a public HTTPS URL with a valid certificate, signature verification on, and alerting on webhook failures
* Templates approved for WhatsApp, with opt in wording on your website, forms and receipts
* Support hours, first response target and escalation path written down for agents
* Privacy notice updated to name the channels you use and why, as described in [SECURITY.md](SECURITY.md)
* Backup and restore tested, including conversation and message tables
* A named owner for each channel account, so access can be removed quickly when staff change

## Simulated today, live tomorrow

| Channel | In the demo today | To go live |
| --- | --- | --- |
| WhatsApp | Simulated conversations | WhatsApp Cloud API app, WABA, verified number, templates, webhook adapter |
| Messenger | Simulated conversations | Meta app, Page token, app review, webhook adapter |
| Instagram | Simulated conversations | Professional account linked to Page, app review, webhook adapter |
| Telegram | Simulated conversations | BotFather bot, token, webhook adapter |
| Email | Simulated conversations | Inbound parse, IMAP polling or Postfix piping, plus outbound SMTP |

The agent workflow does not change when a channel goes live. Only the source of the messages changes, from sample data in the browser to a verified provider webhook writing into PostgreSQL.
