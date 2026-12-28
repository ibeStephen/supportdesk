# API reference

This document describes the SupportDesk Pro backend API in two parts:

1. **Implemented endpoints** that exist in `backend/` today: health, auth, tickets, assets, users and knowledge base.
2. **Proposed webhook contract** for channel integrations and outbound events. These routes are not implemented yet. They are specified here so the adapters described in [CHANNELS.md](CHANNELS.md) can be built consistently, and so nobody mistakes the simulated demo inbox for a live integration.

## Basics

| Item | Value |
| --- | --- |
| Base URL, local | `http://localhost:4000` |
| Base URL, production | Your HTTPS domain, for example `https://helpdesk.example.co.ke` |
| Format | JSON request and response bodies |
| Body size limit | 1 MB |
| Dates | ISO 8601 timestamps in UTC, for example `2026-12-28T09:15:00.000Z` |
| IDs | Positive whole numbers for database records |

Send `Content-Type: application/json` on requests with a body.

## Authentication

Log in to receive a JSON Web Token, then send it on every protected request:

```http
Authorization: Bearer <token>
```

Tokens are signed with the server `JWT_SECRET` and expire after 8 hours. The token payload carries the user `id`, `name`, `email`, `role`, `department_id` and `department_name`. There is no refresh token flow yet, so clients log in again when a token expires.

Roles are `admin`, `agent` and `requester`. Role rules are enforced on the server:

* Requesters list, view and comment only on their own tickets, and never receive internal notes.
* Only admins and agents can change ticket status, priority or assignee, create or update assets, and list assignable users.

### POST /api/auth/login

Anyone. Exchange email and password for a token.

Request:

```json
{
  "email": "brian@supportdesk.local",
  "password": "the-password-you-set"
}
```

Response `200`:

```json
{
  "token": "<jwt>",
  "user": {
    "id": 2,
    "name": "Brian Otieno",
    "email": "brian@supportdesk.local",
    "role": "agent",
    "department_id": 1,
    "department_name": "IT"
  }
}
```

The seeded people are fictional and their password hashes are placeholders. Login only works after you set real bcrypt hashes as described in `backend/schema.sql`.

Errors: `400` when email or password is missing, `401` with `Invalid email or password.` for both unknown emails and wrong passwords, `500` when server authentication is not configured.

### GET /api/auth/me

Signed in. Returns the current user in the same `user` shape as login. Returns `404` if the account no longer exists.

### GET /api/health

Anyone. Checks the service and database connection. No token needed, which makes it suitable for uptime monitors and load balancer checks.

Response `200`:

```json
{ "status": "ok", "database": "connected" }
```

Response `503` when the database cannot be reached:

```json
{ "status": "error", "database": "unavailable" }
```

## Errors

Errors use a consistent shape:

```json
{ "error": "Ticket not found." }
```

Validation failures on ticket creation also include an `errors` array with one message per problem:

```json
{
  "error": "Title must be at least 3 characters long. Description must be at least 10 characters long.",
  "errors": [
    "Title must be at least 3 characters long.",
    "Description must be at least 10 characters long."
  ]
}
```

| Status | Meaning | Typical cause |
| --- | --- | --- |
| 400 | Bad request | Missing or invalid fields, unknown enum value, invalid status transition, malformed JSON |
| 401 | Unauthenticated | Missing, invalid or expired token, wrong login details |
| 403 | Forbidden | Valid token, but the role or ownership does not allow the action |
| 404 | Not found | Unknown route, ticket, asset, article or user |
| 409 | Conflict | Duplicate asset tag |
| 500 | Server error | Unexpected failure. Details are logged on the server, not returned |
| 503 | Service unavailable | Health check cannot reach the database |

## Tickets

### Ticket object

```json
{
  "id": 1042,
  "title": "Finance printer jamming on every second page",
  "description": "The shared printer near the Finance desks jams constantly.",
  "category": "hardware",
  "priority": "high",
  "status": "in_progress",
  "requester_id": 4,
  "assignee_id": 2,
  "department_id": 2,
  "asset_id": 3,
  "created_at": "2026-12-28T06:15:00.000Z",
  "updated_at": "2026-12-28T07:02:00.000Z",
  "resolved_at": null,
  "requester_name": "Grace Mwangi",
  "assignee_name": "Brian Otieno",
  "department_name": "Finance",
  "asset_tag": "KE-PRN-001",
  "sla_deadline": "2026-12-28T14:15:00.000Z",
  "sla_breached": false
}
```

`sla_deadline` and `sla_breached` are calculated by the server on every response from the priority policy: critical 4 hours, high 8, medium 24, low 72, counted from `created_at`.

### Enums and workflow

| Field | Allowed values |
| --- | --- |
| `category` | `hardware`, `network`, `software`, `email`, `telephony`, `security`, `facilities` |
| `priority` | `low`, `medium`, `high`, `critical` |
| `status` | `open`, `in_progress`, `on_hold`, `resolved`, `closed` |

Allowed status transitions:

| From | Can move to |
| --- | --- |
| `open` | `in_progress`, `on_hold`, `resolved`, `closed` |
| `in_progress` | `open`, `on_hold`, `resolved`, `closed` |
| `on_hold` | `open`, `in_progress`, `closed` |
| `resolved` | `open`, `closed` |
| `closed` | `open` |

Moving to `resolved` or `closed` stamps `resolved_at` if it is not already set. Reopening to `open` clears it.

### GET /api/tickets

Signed in. Returns `{ "tickets": [...] }`, newest first, capped at 200 rows. There is no pagination parameter yet, so use filters to narrow large queues. Requesters only receive their own tickets regardless of filters.

| Query parameter | Values | Notes |
| --- | --- | --- |
| `status` | One ticket status | Invalid values return `400` |
| `priority` | One priority | Invalid values return `400` |
| `category` | One category | Invalid values return `400` |
| `assignee` | User ID or `unassigned` | Anything else returns `400` |
| `search` | Free text | Matches title and description, case insensitive |

Example:

```bash
curl -H "Authorization: Bearer <token>" \
  "http://localhost:4000/api/tickets?status=open&priority=critical&search=wifi"
```

### POST /api/tickets

Signed in. Creates a ticket owned by the caller, with status `open`, and writes an activity log entry.

Request:

```json
{
  "title": "Warehouse Wi-Fi keeps dropping",
  "description": "Scanners in the Warehouse office lose Wi-Fi every few minutes since early morning.",
  "category": "network",
  "priority": "critical",
  "department_id": 6,
  "asset_id": null
}
```

| Field | Required | Rules |
| --- | --- | --- |
| `title` | Yes | 3 to 200 characters after trimming |
| `description` | Yes | 10 to 5000 characters after trimming |
| `category` | No | Defaults to `hardware`, must be a valid category |
| `priority` | No | Defaults to `medium`, must be a valid priority |
| `department_id` | No | Positive whole number. Defaults to the caller department |
| `asset_id` | No | Positive whole number, links the ticket to an asset |

Response `201`: `{ "ticket": { ... } }` in the ticket object shape above. Invalid input returns `400` with the `errors` array.

### GET /api/tickets/:id

Signed in. Returns one ticket with its comments and activity history:

```json
{
  "ticket": { "id": 1042, "status": "in_progress", "sla_breached": false },
  "comments": [
    {
      "id": 501,
      "ticket_id": 1042,
      "body": "Cleared the jam and ordered a replacement roller kit.",
      "is_internal": false,
      "created_at": "2026-12-28T07:02:00.000Z",
      "author_id": 2,
      "author_name": "Brian Otieno",
      "author_role": "agent"
    }
  ],
  "activity": [
    {
      "id": 901,
      "action": "created",
      "detail": "Ticket created with priority high",
      "created_at": "2026-12-28T06:15:00.000Z",
      "user_name": "Grace Mwangi"
    }
  ]
}
```

Requesters receive `403` for tickets they do not own, and internal notes are removed from their `comments` list. Unknown IDs return `404`, malformed IDs return `400`.

### PATCH /api/tickets/:id

Admin and agent only. Requesters receive `403`. Send any combination of:

```json
{
  "status": "resolved",
  "priority": "medium",
  "assignee_id": 3
}
```

`assignee_id` accepts a user ID, or `null` to unassign. Each change writes an activity log entry. Invalid enum values, invalid transitions and empty updates return `400`. Response `200` is `{ "ticket": { ... } }` with fresh SLA fields.

### POST /api/tickets/:id/comments

Signed in, with the same ownership rule as viewing. Adds a comment, updates the ticket timestamp and logs the activity.

Request:

```json
{
  "body": "The replacement roller kit arrives tomorrow morning.",
  "is_internal": false
}
```

`body` is required, 1 to 5000 characters. `is_internal: true` creates an internal note, and is honoured only for admins and agents. A requester sending `is_internal: true` gets a normal public comment. Response `201` is `{ "comment": { ... } }` including author name and role.

## Assets

Asset object fields: `id`, `asset_tag`, `name`, `category`, `serial_number`, `status`, `location`, `assigned_to`, `department_id`, `purchase_date`, `created_at`, `updated_at`, plus `assigned_to_name` and `department_name` when those links exist. Asset statuses are `in_use`, `in_store`, `under_repair` and `retired`.

### GET /api/assets

Signed in. Returns `{ "assets": [...] }` ordered by asset tag. Filters: `status` with validation, `category` exact match, and `search` across name, asset tag and serial number.

### POST /api/assets

Admin and agent only. `asset_tag`, `name` and `category` are required. `status` defaults to `in_store`. Optional fields: `serial_number`, `location`, `assigned_to`, `department_id`, `purchase_date`. Response `201` is `{ "asset": { ... } }`. A duplicate `asset_tag` returns `409`.

```json
{
  "asset_tag": "KE-LAP-010",
  "name": "Lenovo ThinkPad T14 laptop",
  "category": "laptop",
  "serial_number": "T14KE010",
  "status": "in_store",
  "location": "IT store, Head Office Thika"
}
```

### PATCH /api/assets/:id

Admin and agent only. Accepts any of `name`, `category`, `serial_number`, `status`, `location`, `assigned_to`, `department_id` and `purchase_date`. An empty string clears a field to null. No editable fields returns `400`, an unknown asset returns `404`, and success returns `{ "asset": { ... } }`.

## Users

### GET /api/users

Admin and agent only. Returns `{ "users": [...] }` with `id`, `name`, `email`, `role`, `department_id` and `department_name` for staff who can be assigned tickets. Pass `?role=agent` or `?role=admin` to narrow the list. Requester accounts are never returned by this endpoint.

## Knowledge base

### GET /api/kb

Signed in. Returns `{ "articles": [...] }` ordered by title, each with `id`, `title`, `category`, `body`, `created_at` and `updated_at`. Filters: `category` exact match and `search` across title and body.

### GET /api/kb/:id

Signed in. Returns `{ "article": { ... } }` with the same fields plus `author_name`. Unknown IDs return `404`, malformed IDs return `400`.

## Endpoint summary

| Method | Endpoint | Auth | Status |
| --- | --- | --- | --- |
| GET | `/api/health` | None | Implemented |
| POST | `/api/auth/login` | None | Implemented |
| GET | `/api/auth/me` | Bearer token | Implemented |
| GET | `/api/tickets` | Bearer token | Implemented |
| POST | `/api/tickets` | Bearer token | Implemented |
| GET | `/api/tickets/:id` | Bearer token | Implemented |
| PATCH | `/api/tickets/:id` | Admin or agent | Implemented |
| POST | `/api/tickets/:id/comments` | Bearer token | Implemented |
| GET | `/api/assets` | Bearer token | Implemented |
| POST | `/api/assets` | Admin or agent | Implemented |
| PATCH | `/api/assets/:id` | Admin or agent | Implemented |
| GET | `/api/users` | Admin or agent | Implemented |
| GET | `/api/kb` | Bearer token | Implemented |
| GET | `/api/kb/:id` | Bearer token | Implemented |
| GET and POST | `/api/webhooks/whatsapp` | Meta verify token and signature | Proposed, not implemented |
| GET and POST | `/api/webhooks/meta` | Meta verify token and signature | Proposed, not implemented |
| POST | `/api/webhooks/telegram` | Telegram secret token header | Proposed, not implemented |
| POST | `/api/webhooks/email` | Inbound provider signature or shared secret | Proposed, not implemented |

## Webhooks

Everything below is the design to implement for live channels. The demo inbox is simulated and sends none of these requests. Setup steps for each provider are in [CHANNELS.md](CHANNELS.md), and the security rules are in [SECURITY.md](SECURITY.md).

### Shared receiver behaviour

Every inbound webhook receiver must:

1. Read the raw body and verify the provider signature or secret before parsing or trusting fields.
2. Store the raw event, or enqueue it, then return `200` quickly. Providers retry on timeouts and non 2xx responses.
3. Deduplicate on the provider message ID with a unique database constraint. A repeat delivery returns `200` and creates nothing new.
4. Normalise the event into a contact, conversation and message, then create a ticket or attach the message to the open ticket for that conversation.
5. Return `401` or `403` for bad signatures, `400` for malformed payloads, and never leak internal errors or stack traces to the provider.

A normalised internal message, whatever the channel, should carry at least:

```json
{
  "channel": "whatsapp",
  "provider_message_id": "wamid.example123",
  "contact_external_id": "254700000000",
  "contact_display_name": "Example Customer",
  "conversation_external_id": "254700000000",
  "direction": "inbound",
  "type": "text",
  "body": "Hello, our office printer is showing an error.",
  "media": [],
  "received_at": "2026-12-28T09:15:00.000Z"
}
```

### WhatsApp Cloud API: `/api/webhooks/whatsapp`

Verification handshake. Meta sends a GET with query parameters when you save the callback URL:

```text
GET /api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=<your-token>&hub.challenge=123456789
```

If `hub.verify_token` matches `WHATSAPP_VERIFY_TOKEN`, respond `200` with the `hub.challenge` value as plain text. Otherwise respond `403`.

Inbound message event. Meta POSTs JSON and signs it in the `X-Hub-Signature-256` header as `sha256=<hmac>`, computed with your app secret over the raw body. A trimmed example:

```json
{
  "object": "whatsapp_business_account",
  "entry": [
    {
      "id": "<waba-id>",
      "changes": [
        {
          "field": "messages",
          "value": {
            "messaging_product": "whatsapp",
            "metadata": {
              "display_phone_number": "254700000001",
              "phone_number_id": "<phone-number-id>"
            },
            "contacts": [
              { "profile": { "name": "Example Customer" }, "wa_id": "254700000000" }
            ],
            "messages": [
              {
                "from": "254700000000",
                "id": "wamid.example123",
                "timestamp": "1767000000",
                "type": "text",
                "text": { "body": "Hello, our office printer is showing an error." }
              }
            ]
          }
        }
      ]
    }
  ]
}
```

The same endpoint also receives `statuses` arrays for sent, delivered, read and failed updates on outbound messages. Match them by message ID and update the conversation. Media messages carry a media ID and mime type instead of a file, so the adapter fetches the media through the Cloud API and stores it privately.

Outbound replies are not webhooks. The adapter sends them through the WhatsApp Cloud API with the business access token, as free form text inside the 24 hour customer service window, or as an approved template outside it.

### Messenger and Instagram: `/api/webhooks/meta`

The verification handshake matches WhatsApp, using `META_WEBHOOK_VERIFY_TOKEN`, and POST bodies carry the same `X-Hub-Signature-256` signature. Messenger events arrive with `"object": "page"` and Instagram events with `"object": "instagram"`. A trimmed Messenger example:

```json
{
  "object": "page",
  "entry": [
    {
      "id": "<page-id>",
      "time": 1767000000000,
      "messaging": [
        {
          "sender": { "id": "<page-scoped-id>" },
          "recipient": { "id": "<page-id>" },
          "timestamp": 1767000000000,
          "message": {
            "mid": "m_example123",
            "text": "Hi, I cannot sign in to my email."
          }
        }
      ]
    }
  ]
}
```

Handle `message` events, `postback` events from buttons and menus, and delivery or read receipts if subscribed. Ignore events where `message.is_echo` is true, because those are your own Page replies coming back. Store the sender ID as the contact identity for that surface. It is scoped to your Page or Instagram account and is not a public profile ID.

### Telegram: `/api/webhooks/telegram`

Register the webhook with a secret token, then require the `X-Telegram-Bot-Api-Secret-Token` header to match `TELEGRAM_WEBHOOK_SECRET` on every POST. A trimmed update:

```json
{
  "update_id": 900001,
  "message": {
    "message_id": 42,
    "from": {
      "id": 123456789,
      "is_bot": false,
      "first_name": "Example",
      "username": "example_customer"
    },
    "chat": { "id": 123456789, "type": "private" },
    "date": 1767000000,
    "text": "/newticket Printer in Finance is jamming again"
  }
}
```

Deduplicate on `update_id` and on the chat plus message ID pair. Button presses arrive as `callback_query` updates and must be answered through the Bot API so the customer client stops showing a loading state. Agent replies go out through the Bot API `sendMessage` method to the stored chat ID.

### Email: `/api/webhooks/email`

Inbound email providers differ in field names, so the adapter should normalise each provider payload into one internal shape before ticket logic runs. A normalised payload, after provider signature or shared secret verification:

```json
{
  "provider": "inbound-parse",
  "message_id": "<abc123@mail.example.co.ke>",
  "from": { "name": "Example Customer", "email": "customer@example.co.ke" },
  "to": ["support@example.co.ke"],
  "subject": "Re: [SD-1042] Finance printer jamming",
  "text": "The printer jammed again this morning, same error as before.",
  "html": null,
  "in_reply_to": "<def456@helpdesk.example.co.ke>",
  "references": ["<def456@helpdesk.example.co.ke>"],
  "headers": {
    "auto_submitted": null
  },
  "attachments": [
    {
      "filename": "printer-error.jpg",
      "content_type": "image/jpeg",
      "size_bytes": 184320,
      "download_url": "<provider-url-to-fetch-promptly>"
    }
  ],
  "received_at": "2026-12-28T09:15:00.000Z"
}
```

Threading order: match `in_reply_to` and `references` against stored message IDs first, then the `[SD-####]` reference in the subject, then a plus address such as `support+1042@example.co.ke`. If nothing matches, create a new ticket. Drop or quarantine mail with auto reply headers, mail from your own support address, and mail that fails the provider spam checks, so loops and junk never reach the queue.

### Outbound event webhooks

For integrations such as a CRM or a reporting pipeline, SupportDesk Pro can later POST ticket events to subscriber URLs. Proposed shape:

```json
{
  "id": "evt_example123",
  "type": "ticket.resolved",
  "created_at": "2026-12-28T10:00:00.000Z",
  "data": {
    "ticket_id": 1042,
    "status": "resolved",
    "priority": "high",
    "category": "hardware",
    "assignee_id": 2,
    "channel": "email",
    "sla_breached": false
  }
}
```

Proposed event types: `ticket.created`, `ticket.updated`, `ticket.assigned`, `ticket.commented`, `ticket.resolved`, `ticket.closed` and `ticket.sla_breached`. Each delivery should be signed with a per subscriber secret in an `X-SupportDesk-Signature` header, using HMAC SHA256 over the timestamp and raw body, and retried with backoff on non 2xx responses. Subscribers must deduplicate on the event `id` and verify the timestamp is recent, which protects against replay.

## Versioning and change policy

The implemented API has no version prefix yet. Before external clients depend on it, introduce `/api/v1` routes or an equivalent versioning scheme, keep old routes working during a published deprecation window, and record changes in this file. Additive fields in responses are safe for clients that ignore unknown fields. Renaming or removing fields, tightening validation and changing enum values are breaking changes and need a new version.
