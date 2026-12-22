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

There are no automated tests. To verify a change end to end, start a second server on a spare port (`PORT=8040 npx tsx src/index.ts`; the developer's own dev server normally holds 8000) and call the endpoints. Remove any test rows you create afterwards.

Prisma: the config file has a non-default name, **`prisma7.config.ts`**, so pass `--config` to every Prisma CLI command:

```bash
npx prisma generate --config prisma7.config.ts                  # writes the client to generated/prisma (gitignored)
npx prisma migrate dev --name <name> --config prisma7.config.ts
npx prisma db seed --config prisma7.config.ts                   # runs prisma/seed.ts via tsx
```

After a fresh clone, or after any schema change, run `prisma generate`. Code imports the client from `generated/prisma/client.js`, not from `@prisma/client`. The seed is idempotent and create-only (it never overwrites what a super admin edited): it creates the first SUPER_ADMIN, the default plans, the free-trial settings, extra industries and the starter feature flags with their rules. It needs `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD` and optionally `SUPER_ADMIN_NAME`.

## Environment

[src/config/env.config.ts](src/config/env.config.ts) throws at import time if any required variable is missing. The required variables are `DATABASE_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`, `FRONTEND_URL`, `CLIENT_URL` and `PRODUCTION_CLIENT_URL`. `.env.example` is out of date and does not list them all. CORS ([src/config/cors.config.ts](src/config/cors.config.ts)) accepts `CLIENT_URL`, `PRODUCTION_CLIENT_URL`, same-origin requests, and requests that have no Origin header. The DB adapter is created with `ssl.rejectUnauthorized: false`.

## Architecture

Each feature is split into layers. The file names follow the pattern `<entity>.<layer>.ts` (for example `plan.service.ts`), with an `<area>.` prefix on the older super-admin files (for example `super-admin.admin.service.ts`):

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
- A suspended tenant blocks its branch staff. `authenticate` rejects a MANAGER or EMPLOYEE whose branch owner is not ACTIVE. Suspending a tenant also revokes the sessions of the owner and all their staff; branch statuses are left unchanged. Any future tenant-side login must apply the same check.
- `app.set("trust proxy", 1)` is on (the API runs behind Render's proxy), so `req.ip` is the client's IP.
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
- Every subscription row is created by `createSubscriptionForBranch` in [src/repositories/subscription.repository.ts](src/repositories/subscription.repository.ts). New branches get their terms from `resolveSubscriptionTerms`; plan changes and renewals get theirs from [src/services/super-admin.subscription.service.ts](src/services/super-admin.subscription.service.ts). Do not create subscriptions anywhere else. A branch is ACTIVE when its subscription is ACTIVE or TRIAL, and INACTIVE while a payment is pending.
- Creating a tenant or a branch takes either `startTrial: true` (plan and length come from `TrialSettings`) or `planCode` + `billingCycle` + payment fields, never both. `checkSubscriptionChoice` in [src/schemas/subscription.schema.ts](src/schemas/subscription.schema.ts) returns a 400 if plan or payment fields are sent with `startTrial`. Swagger's pre-filled example sends all of them, so that request fails as-is.
- **Each period and each plan change is its own row.** Rows are linked by `previousSubscriptionId` and labelled by `changeType`. Rows are never rewritten to a new plan. For a branch, `findBranchSubscriptionState` returns:
  - **current:** ACTIVE or TRIAL, with `startsAt <= now < endsAt`. Use `liveSubscriptionWhere`.
  - **upcoming:** a prepaid renewal, ACTIVE with `startsAt` in the future.
  - **pending:** a PENDING row waiting for payment.
  - **pastDue:** a paid period that ended unpaid (PAST_DUE) and is in its grace days.
  - **latest:** the most recent row of any status.
  
  A branch has at most one upcoming row and one pending row; the service checks this and returns 409.
- `activateSubscription` starts a row once it's paid, whether paid immediately or later through `PATCH /payments/:id/verify`:
  - A row whose `startsAt` is at or after the previous row's end is a renewal. It waits for the previous row to end.
  - Any other row starts now and ends the previous one: a trial becomes EXPIRED, a paid row becomes CANCELLED.
  
  - After a PAST_DUE row, the new row starts where the lapsed period ended (`resumeStart`), so grace days are paid for, and the lapsed row becomes EXPIRED.
  
  Rejecting the only payment of a PENDING row cancels that row.
- Plan-change rules:
  - Upgrades and trial-to-paid conversions start now. The unused value of the current period (`prorationCredit`) is taken off the payment. Plan changes never refund; refunds are recorded separately (see Billing).
  - Downgrades and monthly/yearly switches are scheduled by default (`scheduledPlanId`, `scheduledBillingCycle`). The next renewal uses the scheduled plan.
  - Renewals charge the plan's price at renewal time.
  - A trial can last at most 60 days in total (`TRIAL_MAX_TOTAL_DAYS`).
  - `GET .../subscription/quote` runs the same `planChange` computation, so the preview always matches the real change.
- [src/jobs/trial-expiry.job.ts](src/jobs/trial-expiry.job.ts) runs in-process every 15 minutes:
  - It expires trials whose `endsAt` has passed and deactivates the branch unless the branch has a paid ACTIVE subscription.
  - It closes paid periods that are over and were set to `cancelAtPeriodEnd` (status CANCELLED) or already replaced by a renewal (status EXPIRED).
  - A paid period that runs out with no renewal becomes PAST_DUE with `graceEndsAt = endsAt + graceDays`; the branch stays ACTIVE. With 0 grace days it becomes EXPIRED at once.
  - PAST_DUE rows past `graceEndsAt` become EXPIRED and the branch INACTIVE.
  - It sends the automatic reminder e-mails. Each step is isolated, so one failing does not stop the others.
  - **The developer's dev server runs this job too**, against the same database, and sends real e-mails through the configured SMTP account. Tests that create subscriptions ending within 7 days should set `BillingSettings.remindersEnabled = false` while they run and stub `transporter.sendMail` (run the API in-process).
- Migrations that rename or convert columns are written by hand, because `prisma migrate dev` cannot run non-interactively when data would be lost. Use `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script --config prisma7.config.ts` to get the generated SQL, edit it, then run `prisma migrate deploy`.

### Billing and collections

- Routes are under `/api/v1/super-admin/billing` (permission area BILLING): `summary`, `dues`, `payments` (list, export, detail, `refund`, `invoice`), `invoices` (list, detail, `pdf`), `reminders`, `branches/:branchId/remind` and `settings`. The older `/super-admin/payments` routes (pending list, verify, reject) stay unchanged.
- `BillingSettings` is a single row (id = 1): `graceDays` (0-30), `reminderDaysBefore` (default [7, 3, 1]), `remindersEnabled`, GST settings, the seller's details printed on invoices, and the invoice number counter. Read it through `getBillingSettings`, which creates the row if it's missing.
- `accessSubscriptionWhere` (live OR in grace) decides whether a branch may work. Use it, not `liveSubscriptionWhere`, for access checks such as feature flags or reactivating a branch. `liveSubscriptionWhere` stays the "current paid period or trial" for billing logic and MRR.
- **GST:** plan prices exclude tax. When `taxEnabled`, `taxRate`% is added when the payment row is created (`createSubscriptionForBranch` via `taxForBranch`): `amount` is the total, and `taxableAmount` and `taxAmount` are the split. A buyer in the seller's state (branch state, else the tenant's) pays CGST + SGST; otherwise IGST. All calculations are in [src/utils/billing-tax.ts](src/utils/billing-tax.ts). Enabling tax needs the seller's `legalName`, `gstin` and `state`. Plan-change and renewal amounts in services are before tax.
- **Invoices** are issued automatically by `issueInvoicesForSubscription` (in `activateSubscription`, in `createSubscriptionForBranch` for rows that start ACTIVE, and on the legacy verify path), one per SUCCESS payment. They copy the seller and buyer details, so later edits don't change them. Numbers look like `KO/2026-27/00001`: prefix, Indian financial year, and a global running sequence that is never reused. PDFs are rendered on demand with `pdfkit` ([src/services/invoice-pdf.service.ts](src/services/invoice-pdf.service.ts)) using built-in Helvetica, so amounts are written as "INR" with no rupee sign. Payments made before billing existed get an invoice through `POST /billing/payments/:id/invoice`.
- **Refunds** are only recorded; money is returned by hand. `refundedAmount` on the payment tracks the total, and the status becomes PARTIALLY_REFUNDED or REFUNDED. A full refund cancels the subscription it paid for if that is still running, upcoming, pending or in grace. Payment states that count as paid: `PAID_PAYMENT_STATUSES` in [src/repositories/invoice.repository.ts](src/repositories/invoice.repository.ts). There are no GST credit notes yet.
- **Reminders** are e-mail only (WhatsApp comes with messaging) and logged in `BillingReminder`:
  - Automatic ones are unique per (subscription, channel, `daysBefore`). A failed one is retried up to 3 times.
  - `reminderDayFor` picks the smallest configured day that is at least the days left, so a branch never gets the 7-day, 3-day and 1-day reminders all at once.
  - Manual ones (`/remind`) choose TRIAL_ENDING, DUE_SOON, PAST_DUE or EXPIRED from the branch state. A failed send returns 502 but is still logged.
- When grace ends, the branch is INACTIVE but staff can still log in. The tenant app (not built yet) should show "renew to continue" and let the owner renew.

### Industries and feature flags

- `Industry` rows replace the old `BusinessType` enum. The API still names the field `businessType`; its value is an industry `code` (for example "SALON"). It is normalized ("nail studio" becomes NAIL_STUDIO) and checked against the database with `findActiveIndustryByCodeOrThrow`, so archived or unknown codes get a 400. Tenant responses include `businessType` (the code) and `industry`. `/super-admin/business-types` now lists the active industries.
- A `FeatureFlag` has one cell per plan and one per industry (`FeatureFlagRule`). A missing cell falls back to `defaultEnabled`. A tenant's `TenantFeatureOverride` beats every rule.
- `evaluateFlag` in [src/services/feature-flag.service.ts](src/services/feature-flag.service.ts) is the only resolver. It checks in this order:
  1. An archived flag is off.
  2. A tenant override wins.
  3. With no running subscription, trial or grace period (`accessSubscriptionWhere`), the flag is off.
  4. The plan cell AND the industry cell must both be on.
  5. Rollout: the bucket `sha256(key:adminId) % 100` must be below `rolloutPercent`.
- Because both cells fall back to the same default, a plan-gated flag uses `defaultEnabled: true` with explicit "off" rules for the plans that don't include it.
- Routes are `/api/v1/super-admin/industries` and `/api/v1/super-admin/feature-flags`, permission area FEATURE_FLAGS. Flag keys and industry codes cannot change after creation.
- Flags are not enforced anywhere yet: the only caller of `evaluateFlag` is the support endpoint `GET /feature-flags/evaluate`. When the tenant-side apps are built, gate their routes and menus through `evaluateFlag`; don't write a second resolver.
- [docs/industries-and-feature-flags-api.pdf](docs/industries-and-feature-flags-api.pdf) is a frontend-facing guide to these APIs. Update it if you change them.

### Audit log

- Every platform-admin write must record an audit entry. After the service call succeeds, call `recordAudit(getAuditContext(req), {...})`, or the helpers `auditTenantAction`, `auditBranchAction` and `auditPaymentAction`, which look up the target's label. These are in [src/services/audit-log.service.ts](src/services/audit-log.service.ts). Add new actions, with a UI label, to [src/constants/audit-actions.ts](src/constants/audit-actions.ts).
- A failed audit write is logged and does not fail the request.
- `AuditLog` is append-only: never add update or delete code for it.

### Gotchas

- ESM with `NodeNext` resolution: relative imports in `.ts` files **must use the `.js` extension**.
- [src/routes/super-admin.admin.routes.ts](src/routes/super-admin.admin.routes.ts) (`/super-admin/admins`) mounts the admin and branch routes on one router, so `/:branchId` shadows `/:adminId` and the admin update, suspend and activate routes are never reached. The frontend uses these URLs, so do not change them. The working replacements are in [src/routes/super-admin.tenant.routes.ts](src/routes/super-admin.tenant.routes.ts), under `/api/v1/super-admin/tenants`. Branch routes there are `/tenants/branches/:branchId/...` and are registered before `/:adminId`, as are `/summary` and `/export`. Keep that order when you add routes. Subscription changes on that router use the BILLING permission area; everything else uses TENANTS.
- Query parameters validated with Zod use the helpers in [src/schemas/common.schema.ts](src/schemas/common.schema.ts), which treat an empty string as "not provided" and coerce numbers and dates.
- Some models use soft delete (`deletedAt`). Repository queries filter on `deletedAt: null`.
- The pino logger redacts `password`, tokens, and the authorization and cookie headers. In development it uses `pino-pretty`.
- `.claude/skills/` (mirrored in `.agents/skills/` and `.windsurf/skills/`) holds Prisma 7 reference skills, which are useful for CLI and client API questions.
