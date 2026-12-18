# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Koowner backend: a REST API for a multi-branch salon management platform. Express 5 + TypeScript (ESM), PostgreSQL through Prisma 7, using the `@prisma/adapter-pg` driver adapter. The domain model and access rules are documented in the header comment of [prisma/schema.prisma](prisma/schema.prisma). Read it before you touch the data model.

Role hierarchy: `SUPER_ADMIN` (Koowner staff) creates `ADMIN`s (salon owners, also called "tenants"). Each admin owns `Branch`es, and subscriptions are billed **per branch**. Each branch has exactly one `MANAGER` and many `EMPLOYEE`s. Customers are shared across all of one admin's branches. So far only the super-admin surface (`/api/v1/super-admin/...`) and auth are implemented.

## Commands

```bash
npm run dev          # tsx watch src/index.ts
npm run build        # tsc -> dist/
npm start            # node dist/src/index.js  (rootDir is ".", so output is under dist/src)
npm run type-check   # tsc --noEmit (no linter or test runner is configured)
```

Prisma: the config file has a non-default name, **`prisma7.config.ts`**, so pass `--config` to every Prisma CLI command:

```bash
npx prisma generate --config prisma7.config.ts                  # writes the client to generated/prisma (gitignored)
npx prisma migrate dev --name <name> --config prisma7.config.ts
npx prisma db seed --config prisma7.config.ts                   # runs prisma/seed.ts via tsx
```

After a fresh clone, or after any schema change, run `prisma generate`. Code imports the client from `generated/prisma/client.js`, not from `@prisma/client`. The seed is idempotent: it upserts the first SUPER_ADMIN and the default plans, and needs `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD` and optionally `SUPER_ADMIN_NAME`.

## Environment

[src/config/env.config.ts](src/config/env.config.ts) throws at import time if any required variable is missing. The required variables are `DATABASE_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`, `FRONTEND_URL`, `CLIENT_URL` and `PRODUCTION_CLIENT_URL`. `.env.example` is out of date and does not list them all. CORS ([src/config/cors.config.ts](src/config/cors.config.ts)) accepts `CLIENT_URL`, `PRODUCTION_CLIENT_URL`, same-origin requests, and requests that have no Origin header. The DB adapter is created with `ssl.rejectUnauthorized: false`.

## Architecture

Each feature is split into layers, and the file names follow the pattern `<area>.<entity>.<layer>.ts`, for example `super-admin.admin.service.ts`:

- **routes/**: an Express `Router` for each feature, mounted in [src/index.ts](src/index.ts) under `/api/v1/...`. Protected routers call `router.use(authenticate, requirePasswordChangeComplete, ...)` once at the top. Platform-admin (super admin) routers use `requirePermission(area, level)`, never `authorizeRoles(SUPER_ADMIN)` (see Platform staff below).
- **schemas/**: Zod (v4) schemas, which also export the inferred body and query types. `validate({ body, params, query })` replaces `req.body` and `req.query` with the parsed values but only checks `params`. Validation failures become a `ValidationError` with a `[{ field, message }]` list.
- **controllers/**: wrapped in `asyncHandler`. They read `req.user`, call a service, and respond through `sendResponse(res, status, { message, data, meta })`, which produces `{ success, message, data, meta }`.
- **services/**: business rules. They throw the typed errors in `utils/errors/` (`BadRequestError`, `NotFoundError`, `ConflictError`, etc., all subclasses of `ApiError`). The global `errorMiddleware` maps these to their status code; any other error becomes a 500. Stack traces are included only when `NODE_ENV=development`.
- **repositories/**: all Prisma access, through the singleton `prisma` from [src/config/db.ts](src/config/db.ts). Multi-step writes use `prisma.$transaction(async (tx) => ...)`. For example, `createAdminWithBranch` creates the user, the admin profile, the first branch, a subscription and a payment in one transaction.

`src/dto/`, `src/validations/`, `config/redis.ts` and `middlewares/rate-limit.middleware.ts` are empty placeholders.

### Auth model

- Access token: a JWT that lasts 15 minutes and is sent as `Authorization: Bearer`. Refresh token: a JWT that lasts 7 days, is stored in an HttpOnly cookie, and keeps only its **hash** in the `RefreshToken` table. Each `RefreshToken` row is a device session. Both tokens carry `sessionId`, and the refresh token's `jti` must equal `sessionId`.
- `authenticate` checks the token signature and then calls the DB on every request: the user must exist and have `status === "ACTIVE"`, and the session must not be revoked or expired. This means suspending a user or revoking a session takes effect immediately. It then fills in `req.user` (typed in [src/types/express.d.ts](src/types/express.d.ts)).
- Users created by a super-admin have `mustChangePassword`. `requirePasswordChangeComplete` blocks them from everything except auth endpoints such as `/auth/change-password`.
- Password-reset tokens are also stored hashed (`PasswordResetToken`) and delivered through nodemailer ([src/services/email.service.ts](src/services/email.service.ts)).
- Roles exist both as the Prisma `Role` enum and as `UserRole` in [src/constants/roles.ts](src/constants/roles.ts). The values match, and code uses both.

### API docs (Swagger)

- Swagger UI is at `/api/docs` and the raw OpenAPI 3.1 JSON is at `/api/docs.json`. Docs are on outside production; in production they are on only when `ENABLE_API_DOCS=true`.
- The document is built in [src/docs/openapi.ts](src/docs/openapi.ts). Request bodies, params and queries are generated from the routes' own Zod schemas with `z.toJSONSchema`, so they stay in sync automatically. **When you add or change a route, add or update its entry in `operations` there**, including its permission and the schema of its response `data`.
- CORS always allows same-origin requests (Origin host equals the `Host` header), so "Try it out" works on any domain. A disallowed origin gets a 403 rather than a 500.

### Platform staff and permissions

- All platform-admin staff are users with `role = SUPER_ADMIN`. `User.platformRole` (SUPER_ADMIN, FINANCE, SUPPORT, READ_ONLY) decides what each one can do. The matrix lives in code, in [src/constants/permissions.ts](src/constants/permissions.ts); it is not stored in the database.
- Guard platform-admin routes with `requirePermission(PermissionArea.X, PermissionLevel.Y)`. The levels are ordered NONE < VIEW < EDIT < FULL: use VIEW for reads, EDIT for create and update, and FULL for suspend, delete, refund and similar actions. A null `platformRole` means no access.
- Login and `/auth/me` return `platformRole` and `permissions`, which the frontend uses to show or hide areas.
- Staff are created by a super admin with a temporary password (`mustChangePassword`); there is no 2FA. Nobody can change their own role or suspend themselves, and at least one active `SUPER_ADMIN` platform role must always remain.

### Plans, subscriptions and free trial

- Subscriptions are **per branch**. A `Plan` has `monthlyPrice` and an optional `yearlyPrice`; `null` means yearly billing is not offered. For plan limits, `null` means unlimited. Plans are archived (`isActive=false`), not deleted, once they have been used.
- `Subscription.billingCycle` is MONTHLY, YEARLY or TRIAL. Each subscription stores a snapshot of the price (`pricePaid`) and limits at purchase, so plan edits only affect new subscriptions.
- `TrialSettings` is a single row (id = 1) that the super admin edits: on/off, number of days, and plan. A tenant gets at most one trial across all its branches.
- Every new branch subscription goes through `resolveSubscriptionTerms` and `createSubscriptionForBranch` in [src/repositories/subscription.repository.ts](src/repositories/subscription.repository.ts). Do not create subscriptions anywhere else. A branch is ACTIVE when its subscription is ACTIVE or TRIAL, and INACTIVE while a payment is pending.
- [src/jobs/trial-expiry.job.ts](src/jobs/trial-expiry.job.ts) runs in-process every 15 minutes. It marks trials whose `endsAt` has passed as EXPIRED and deactivates the branch unless the branch has a paid ACTIVE subscription.
- Migrations that rename or convert columns are written by hand, because `prisma migrate dev` cannot run non-interactively when data would be lost. Use `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script --config prisma7.config.ts` to get the generated SQL, edit it, then run `prisma migrate deploy`.

### Industries and feature flags

- `Industry` rows replace the old `BusinessType` enum. The API still names the field `businessType`; its value is an industry `code` (for example "SALON"). It is normalized ("nail studio" becomes NAIL_STUDIO) and checked against the database with `findActiveIndustryByCodeOrThrow`, so archived or unknown codes get a 400. Tenant responses include `businessType` (the code) and `industry`. `/super-admin/business-types` now lists the active industries.
- A `FeatureFlag` has one cell per plan and one per industry (`FeatureFlagRule`). A missing cell falls back to `defaultEnabled`. A tenant's `TenantFeatureOverride` beats every rule.
- `evaluateFlag` in [src/services/feature-flag.service.ts](src/services/feature-flag.service.ts) is the only resolver. It checks in this order:
  1. An archived flag is off.
  2. A tenant override wins.
  3. With no ACTIVE or TRIAL subscription, the flag is off.
  4. The plan cell AND the industry cell must both be on.
  5. Rollout: the bucket `sha256(key:adminId) % 100` must be below `rolloutPercent`.
- Because both cells fall back to the same default, a plan-gated flag uses `defaultEnabled: true` with explicit "off" rules for the plans that don't include it.
- Routes are `/api/v1/super-admin/industries` and `/api/v1/super-admin/feature-flags`, permission area FEATURE_FLAGS. Flag keys and industry codes cannot change after creation.

### Audit log

- Every platform-admin write must record an audit entry. After the service call succeeds, call `recordAudit(getAuditContext(req), {...})`, or the helpers `auditTenantAction`, `auditBranchAction` and `auditPaymentAction`, which look up the target's label. These are in [src/services/audit-log.service.ts](src/services/audit-log.service.ts). Add new actions, with a UI label, to [src/constants/audit-actions.ts](src/constants/audit-actions.ts).
- A failed audit write is logged and does not fail the request.
- `AuditLog` is append-only: never add update or delete code for it.

### Gotchas

- ESM with `NodeNext` resolution: relative imports in `.ts` files **must use the `.js` extension**.
- [src/routes/super-admin.admin.routes.ts](src/routes/super-admin.admin.routes.ts) (`/super-admin/admins`) mounts the admin and branch routes on one router, so `/:branchId` shadows `/:adminId` and the admin update, suspend and activate routes are never reached. The frontend uses these URLs, so do not change them. Put new tenant and branch work under `/api/v1/super-admin/tenants`, with distinct path prefixes.
- Query parameters validated with Zod use the helpers in [src/schemas/common.schema.ts](src/schemas/common.schema.ts), which treat an empty string as "not provided" and coerce numbers and dates.
- Some models use soft delete (`deletedAt`). Repository queries filter on `deletedAt: null`.
- The pino logger redacts `password`, tokens, and the authorization and cookie headers. In development it uses `pino-pretty`.
- `.claude/skills/` (mirrored in `.agents/skills/` and `.windsurf/skills/`) holds Prisma 7 reference skills, which are useful for CLI and client API questions.
