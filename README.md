# Service 360 APIs

Multi-module backend boilerplate built with **Node.js + Express + TypeScript**.

## Stack

| Layer | Library |
|---|---|
| HTTP | Express 4 |
| Language | TypeScript (strict, decorators) |
| DI | TypeDI |
| ORM | TypeORM → PostgreSQL |
| Validation | Zod |
| API spec | tsoa (OpenAPI 3 / Swagger) |
| Docs UI | swagger-ui-express |
| Auth | JWT (jsonwebtoken) |

## Quick start

```bash
# 1. Install dependencies
npm install

# 2. Copy the environment template and edit
cp .env.example .env

# 3. Make sure PostgreSQL 15+ is running, then create the database
createdb service_360
psql -v ON_ERROR_STOP=1 --single-transaction -d service_360 -f POSTGRES_DB.sql

# 4. Start the API
npm run dev
# → http://localhost:3000
# → http://localhost:3000/api-docs (Swagger UI)

# 5. (Re)generate the OpenAPI spec when you change controllers
npm run generate:swagger

# 6. Build for production
npm run build && npm start
```

## Database schema

`POSTGRES_DB.sql` is the only schema file. It builds a complete new database, and it can be run
again on an existing one to add whatever is missing. The API does **not** create or update tables at
startup, so apply this file before deploying a version that changes it.

## Project structure

```
src/
├── index.ts                   # Bootstrap (reflect-metadata → DB → listen)
├── app.ts                     # Express app assembly
├── config/
│   ├── constants.ts           # Hard-coded constants
│   ├── env.ts                 # dotenv + Zod-validated env
│   ├── db.ts                  # TypeORM DataSource
│   └── container.ts           # TypeDI Container export
├── middlewares/
│   ├── auth.ts                # JWT Bearer verification
│   ├── cors.ts                # CORS configuration
│   ├── errors.ts              # 404 + global error handler
│   ├── swagger.ts             # swagger-ui-express mount
│   └── validation.ts          # Zod → 400 middleware
├── modules/
│   └── users/
│       ├── users.router.ts    # Manual Express Router
│       ├── users.controller.ts# tsoa-decorated (spec-only)
│       ├── users.service.ts   # Business logic (@Service)
│       ├── users.repository.ts# Data-access (@Service)
│       ├── users.dto.ts       # tsoa request / response models
│       └── users.schema.ts    # Zod validation schemas
├── models/
│   ├── entities/              # TypeORM entities
│   ├── types/                 # Shared TS types (+ Express augmentation)
│   └── interfaces/            # Repository / Service contracts
├── utils/
│   ├── asyncHandler.ts
│   ├── apiResponse.ts
│   ├── apiError.ts
│   ├── httpStatus.ts
│   ├── jwt.ts
│   └── logger.ts
└── generated/                 # tsoa output (gitignored)
```

## Creating a new module

1. Create `src/modules/<name>/` with the 6 files (see `users/` for the blueprint).
2. Register the entity in `src/config/db.ts` → `entities: […]`.
3. Mount the router in `src/app.ts` → `app.use(\`${API_PREFIX}/<name>\`, <Name>Router)`.
4. Run `npm run generate:swagger` to refresh the spec.
5. Add a new migration if needed: `npm run typeorm migration:generate src/migrations/<Description>`.

## Environment variables

| Variable | Default | Description |
|---|---|---|
| `NODE_ENV` | `development` | `development` \| `production` \| `test` |
| `PORT` | `3000` | HTTP port |
| `DATABASE_HOST` | `localhost` | PostgreSQL host |
| `DATABASE_PORT` | `5432` | PostgreSQL port |
| `DATABASE_USER` | `postgres` | PostgreSQL user |
| `DATABASE_PASSWORD` | `postgres` | PostgreSQL password |
| `DATABASE_NAME` | `service_360` | PostgreSQL database |
| `DB_SYNCHRONIZE` | `false` | Auto-sync schema (dev only!) |
| `DB_LOGGING` | `false` | Enable SQL logging |
| `JWT_SECRET` | *(required)* | 32+ char secret for token signing |
| `JWT_EXPIRES_IN` | `1d` | Token expiry |
| `CORS_ORIGIN` | `*` | Allowed origin |
| `API_PREFIX` | `/api/v1` | Global URL prefix |
| `R2_ACCOUNT_ID` | *(optional)* | Cloudflare account ID (R2 media storage) |
| `R2_ACCESS_KEY_ID` | *(optional)* | R2 API token access key (Object Read & Write, scoped to the bucket) |
| `R2_SECRET_ACCESS_KEY` | *(optional)* | R2 API token secret |
| `R2_BUCKET` | *(optional)* | R2 bucket name |
| `R2_PUBLIC_BASE_URL` | *(optional)* | Public URL of the bucket (custom domain or `https://pub-xxx.r2.dev`), no trailing slash |
| `MEDIA_MAX_FILE_SIZE_MB` | `10` | Global per-file upload limit |
| `VAPID_PUBLIC_KEY` | *(optional)* | Web Push VAPID public key |
| `VAPID_PRIVATE_KEY` | *(optional)* | Web Push VAPID private key (keep secret) |
| `VAPID_SUBJECT` | *(optional)* | Contact for push services: `mailto:you@example.com` or an `https://` URL |
| `EMAIL_ENABLED` | `false` | Only `true` sends email; otherwise emails are logged and skipped |
| `SMTP_HOST` | `smtppro.zoho.in` | Zoho SMTP host (`smtp.zoho.in` for free/personal accounts) |
| `SMTP_PORT` | `465` | `465` = TLS, `587` = STARTTLS |
| `SMTP_USER` / `SMTP_PASS` | *(required when enabled)* | Zoho mailbox and its app-specific password |
| `SMTP_FROM_EMAIL` | `SMTP_USER` | Sender address; must be the mailbox or one of its aliases |
| `SMTP_FROM_NAME` | `VYAVAST` | Sender display name |
| `EMAIL_ASSETS_BASE_URL` | `https://www.vyavast.in/brand` | Public folder with the logo images |

## Email (Zoho SMTP)

Code lives in `src/modules/email`, templates in `templates/email` (Handlebars, read at runtime):
`layouts/main.hbs` is the branded shell, `partials/` holds reusable blocks, and each
`<name>.hbs` is one email body.

```ts
await Container.get(EmailService).sendOtp({
  to: user.email,
  recipientName: user.fullName,
  otp,
  purpose: 'password_reset', // email_verification | password_reset | login | generic
  expiresInMinutes: 10,
});
```

The result is `{ sent, messageId }`; `sent` is `false` when email is disabled, and SMTP failures throw.
This only sends the code: generating, hashing, storing and checking it belongs to the calling feature.
For a new OTP purpose add an entry to `OTP_PURPOSES` in `otp-email.ts`. For any other email add a
template and call `sendTemplate()`.

```bash
npm run email:preview                    # render samples to .email-previews/ (sends nothing)
npm run email:test -- you@example.com    # check the SMTP login and send one sample OTP
```

### Registration codes

An organization is created only after its email is verified. `POST /api/auth/register/request-otp`
emails a 6-digit code and `POST /api/auth/register` requires it as `otp`. Codes live in
`email_otps` as an HMAC. Limits are in `OTP_RULES` (`src/modules/otp`): valid for
10 minutes, 5 attempts per code, 3 emails per address and purpose per hour, 60 seconds between
sends. **Registration needs working email**: with `EMAIL_ENABLED=false` it returns 503.

In a Docker `--env-file`, write values without quotes. The server must allow outbound SMTP.

## Push notifications (Web Push)

Admins get a push when staff punch in or out, and a technician gets one when a service call is
assigned to them (`PUT /api/customer-service-requests/:id/assign` or the work-queue bulk assign).
Pushes arrive even when the app is closed. Tables: `push_subscriptions` and `staff_notifications`.

Generate keys once per environment and set all three `VAPID_*` variables:

```bash
npx web-push generate-vapid-keys
```

Without them the API still boots and push is simply off (`GET /api/push/config` returns
`enabled: false`). Changing the keys invalidates existing subscriptions; browsers re-subscribe
on their next visit.

| Endpoint | Purpose |
|---|---|
| `GET /api/push/config` | `{ enabled, publicKey }` |
| `POST /api/push/subscribe` | Register this browser (`PushSubscription.toJSON()`) for the logged-in user |
| `POST /api/push/unsubscribe` | `{ endpoint }`: remove this browser (called on logout) |
| `POST /api/push/test` | Send a test push to the caller's own devices (once per 30 s) |
| `GET /api/staff-portal/notifications` | Staff portal inbox (`PATCH /:id/read`, `POST /read-all`) |

## Media storage (Cloudflare R2)

Images are stored in a **public** R2 bucket and tracked in the `media_assets`
table. The API boots without the `R2_*` keys; the media
endpoints then answer `Media.notConfigured` until all five are set.

| Endpoint | Purpose |
|---|---|
| `POST /api/media` | multipart upload: `entityType`, optional `entityId`, `files[]`. Without `entityId` files are *pending* and are purged after 24h if never attached. |
| `PUT /api/media/attach` | `{ entityType, entityId, mediaIds[] }`: sets the full ordered list for a record (first = primary); images not listed are deleted. |
| `GET /api/media?entityType=&entityId=` | Images of one record. |
| `DELETE /api/media/:id` | Delete one image. |

Files are checked by their actual bytes (JPG/PNG/WEBP), and stored under
`{organizationId}/{entityType}/{yyyy}/{mm}/{uuid}.{ext}`. Product list/detail
responses include `images[]` and `imageUrl` (primary).

**Adding a new owner** (e.g. customer or damage photos): add an entry to
`MEDIA_ENTITY_TYPES` in `src/modules/media/media.config.ts` (and its owner
table in `media.repository.ts`), then use the same `entityType` from the UI.

**One-time R2 setup:** create the bucket → enable public access (custom domain
recommended, or r2.dev) → R2 *Manage API tokens* → create a token with
*Object Read & Write* on that bucket → set the `R2_*` variables and redeploy.
