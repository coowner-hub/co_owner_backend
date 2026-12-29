# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Koowner backend: a REST API for a multi-branch salon management platform. Express 5 + TypeScript (ESM), PostgreSQL through Prisma 7, using the `@prisma/adapter-pg` driver adapter. The domain model and access rules are documented in the header comment of [prisma/schema.prisma](prisma/schema.prisma). Read it before you touch the data model.

Role hierarchy: `SUPER_ADMIN` (Koowner staff) creates `ADMIN`s (salon owners, also called "tenants"). Each admin owns `Branch`es, and subscriptions are billed **per branch**. Each branch has exactly one `MANAGER` and many `EMPLOYEE`s. Customers are shared across all of one admin's branches. So far the super-admin surface (`/api/v1/super-admin/...`), auth (including the tenant-side login) and the tenant side of support tickets (`/api/v1/support/tickets`) are implemented; the tenant apps themselves are not.

## Commands

```bash
npm run dev          # tsx watch src/index.ts
npm run build        # tsc -> dist/
npm start            # node dist/src/index.js  (rootDir is ".", so output is under dist/src)
npm run type-check   # tsc --noEmit (no linter or test runner is configured)
```

There are no automated tests. To verify a change end to end, start a second server on a spare port (`PORT=8040 npx tsx src/index.ts`; the developer's own dev server normally holds 8000) and call the endpoints. Remove any test rows you create afterwards.

When the test must not send real e-mail or must fake an integration, run the API in-process from a tsx script: set `process.env` first (`PORT`, `RUN_JOBS=false`, test Razorpay keys, `RAZORPAY_API_URL` pointing at a local mock), replace `transporter.sendMail` from `src/config/mail.config.ts`, then load `src/index.ts` with a dynamic `import()`. Static imports are hoisted and would read `.env` before your overrides. The dev database is shared, so clean up by the ids you created (subscriptions, payments, invoices and audit rows included) and put back any `BillingSettings` values you changed, such as `nextInvoiceNumber`.

Prisma: the config file has a non-default name, **`prisma7.config.ts`**, so pass `--config` to every Prisma CLI command:

```bash
npx prisma generate --config prisma7.config.ts                  # writes the client to generated/prisma (gitignored)
npx prisma migrate dev --name <name> --config prisma7.config.ts
npx prisma db seed --config prisma7.config.ts                   # runs prisma/seed.ts via tsx
```

After a fresh clone, or after any schema change, run `prisma generate`. Code imports the client from `generated/prisma/client.js`, not from `@prisma/client`. The seed is idempotent and create-only (it never overwrites what a super admin edited): it creates the first SUPER_ADMIN, the default plans, the free-trial settings, extra industries and the starter feature flags with their rules. It needs `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD` and optionally `SUPER_ADMIN_NAME`.

## Environment

[src/config/env.config.ts](src/config/env.config.ts) throws at import time if any required variable is missing. The required variables are `DATABASE_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`, `FRONTEND_URL`, `CLIENT_URL` and `PRODUCTION_CLIENT_URL`. `.env.example` is out of date and does not list them all. CORS ([src/config/cors.config.ts](src/config/cors.config.ts)) accepts `CLIENT_URL`, `PRODUCTION_CLIENT_URL`, `FRONTEND_URL`, same-origin requests, and requests that have no Origin header. The DB adapter is created with `ssl.rejectUnauthorized: false`.

Optional variables (the features they enable answer 503/400 "not configured", or skip WhatsApp sends, while they are missing): `RUN_JOBS` (default true; `false` keeps the subscription job out of this process), `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_API_URL`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_API_URL`.

**No Redis or RabbitMQ (on purpose, for now).** Background work runs in-process through `runInBackground` ([src/utils/background-task.ts](src/utils/background-task.ts), 3 attempts), and the rate limiter ([src/middlewares/rate-limit.middleware.ts](src/middlewares/rate-limit.middleware.ts)) and request metrics are kept in memory, per process. Two in-process jobs run when `RUN_JOBS` is on: the subscription job (every 15 minutes) and the campaign sender (every minute). `config/redis.ts` is an empty placeholder; system status reports both as `NOT_USED`. Don't add either without the user asking.

## Architecture

Each feature is split into layers. The file names follow the pattern `<entity>.<layer>.ts` (for example `plan.service.ts`), with an `<area>.` prefix on the older super-admin files (for example `super-admin.admin.service.ts`):

- **routes/**: an Express `Router` for each feature, mounted in [src/index.ts](src/index.ts) under `/api/v1/...`. Protected routers call `router.use(authenticate, requirePasswordChangeComplete, ...)` once at the top. Platform-admin (super admin) routers use `requirePermission(area, level)`, never `authorizeRoles(SUPER_ADMIN)` (see Platform staff below).
- **schemas/**: Zod (v4) schemas, which also export the inferred body and query types. `validate({ body, params, query })` replaces `req.body` and `req.query` with the parsed values but only checks `params`. Validation failures become a `ValidationError` with a `[{ field, message }]` list.
- **controllers/**: wrapped in `asyncHandler`. They read `req.user`, call a service, and respond through `sendResponse(res, status, { message, data, meta })`, which produces `{ success, message, data, meta }`.
- **services/**: business rules. They throw the typed errors in `utils/errors/` (`BadRequestError`, `NotFoundError`, `ConflictError`, etc., all subclasses of `ApiError`). The global `errorMiddleware` maps these to their status code; any other error becomes a 500. Stack traces are included only when `NODE_ENV=development`.
- **repositories/**: all Prisma access, through the singleton `prisma` from [src/config/db.ts](src/config/db.ts). Multi-step writes use `prisma.$transaction(async (tx) => ...)`. For example, `createAdminWithBranch` creates the user, the admin profile, the first branch, a subscription and a payment in one transaction.

`src/dto/`, `src/validations/` and `config/redis.ts` are empty placeholders.

The newer services (razorpay-billing, webhook, ticket, messaging, dashboard, onboarding, tenant-danger, system) mostly query `prisma` directly instead of going through a repository. Follow the repository rule in new code; move these over when you touch them.

### Auth model

- Access token: a JWT that lasts 15 minutes and is sent as `Authorization: Bearer`. Refresh token: a JWT that lasts 7 days, is stored in an HttpOnly cookie, and keeps only its **hash** in the `RefreshToken` table. Each `RefreshToken` row is a device session. Both tokens carry `sessionId`, and the refresh token's `jti` must equal `sessionId`.
- `authenticate` checks the token signature and then calls the DB on every request: the user must exist and have `status === "ACTIVE"`, and the session must not be revoked or expired. This means suspending a user or revoking a session takes effect immediately. It then fills in `req.user` (typed in [src/types/express.d.ts](src/types/express.d.ts)).
- Users created by a super-admin have `mustChangePassword`. `requirePasswordChangeComplete` blocks them from everything except auth endpoints such as `/auth/change-password`.
- A suspended tenant blocks its branch staff. `authenticate` rejects a MANAGER or EMPLOYEE whose branch owner is not ACTIVE. Suspending a tenant also revokes the sessions of the owner and all their staff; branch statuses are left unchanged. `POST /auth/login` is the tenant-side login (ADMIN, MANAGER, EMPLOYEE); it applies the same check, also refuses deleted businesses, and refuses platform staff (they use `/auth/super-admin/login`). Logins are rate-limited (10 per 15 minutes per IP and e-mail) and forgot-password 5 per 15 minutes.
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
- **Reminders** go by e-mail and WhatsApp (when messaging is set up and an APPROVED template is linked to the purpose; otherwise WhatsApp is skipped and not logged), each logged in `BillingReminder` with its channel. Branches with an AUTHENTICATED or ACTIVE autopay mandate get no automatic renewal reminders:
  - Automatic ones are unique per (subscription, channel, `daysBefore`). A failed one is retried up to 3 times.
  - `reminderDayFor` picks the smallest configured day that is at least the days left, so a branch never gets the 7-day, 3-day and 1-day reminders all at once.
  - Manual ones (`/remind`) choose TRIAL_ENDING, DUE_SOON, PAST_DUE or EXPIRED from the branch state. `channel` is EMAIL, WHATSAPP or BOTH; skipped channels come back in `skipped`. 409 if nothing could be sent; 502 only if every attempt failed (still logged).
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

### Razorpay (payment links and autopay)

- Client in [src/integrations/razorpay.ts](src/integrations/razorpay.ts); billing logic in [src/services/razorpay-billing.service.ts](src/services/razorpay-billing.service.ts). Routes are under `/super-admin/billing`: `payments/:paymentId/payment-link`, `autopay`, `branches/:branchId/autopay` (and `/cancel`).
- A payment link is for a PENDING payment of a PENDING subscription (`reference_id` = payment id, `gatewayOrderId` = plink id). `payment_link.paid` marks it SUCCESS/RAZORPAY and runs `activateSubscription` (invoice included). Rejecting the payment cancels the link.
- Autopay = an `AutopayMandate` backed by a Razorpay subscription (`GatewayPlan` caches Razorpay plans by plan, cycle and amount incl. tax). The first charge is at the end of the current paid period or trial. Each `subscription.charged` creates a renewal row via `createSubscriptionForBranch` + `activateSubscription` (idempotent on `gatewayPaymentId`; a pending manual row is cancelled). A plan change or cancellation through the tenant routes calls `retireAutopay`.
- Webhooks: [src/routes/webhook.routes.ts](src/routes/webhook.routes.ts), mounted at `/api/v1/webhooks` **before `express.json`** (signatures need the raw body). Events are stored in `WebhookEvent` (unique per source + event id), answered at once and processed in the background by [src/services/webhook.service.ts](src/services/webhook.service.ts); failed ones can be retried from `/super-admin/system/webhook-events/:eventId/retry`.
- To test without real keys, set `RAZORPAY_KEY_ID`/`SECRET`/`WEBHOOK_SECRET` in the test process, point `RAZORPAY_API_URL` at a local mock, and sign webhook bodies with HMAC-SHA256 of the raw body.

### Messaging (WhatsApp, Meta Cloud API)

- Client in [src/integrations/whatsapp.ts](src/integrations/whatsapp.ts); logic in [src/services/messaging.service.ts](src/services/messaging.service.ts); routes `/super-admin/messaging` (area MESSAGING).
- `MessagingSettings` (id = 1) has the master switch `whatsappEnabled` and per-category rates for cost estimates. System messages are sent by **purpose** (`MESSAGE_PURPOSES` in [src/constants/messaging.ts](src/constants/messaging.ts) fixes each purpose's variables); `sendForPurpose` uses the APPROVED template linked to that purpose and returns SKIPPED when anything is missing. Never send WhatsApp any other way.
- Templates are created as DRAFT, submitted to Meta, and updated by the `message_template_status_update` webhook or `templates/sync`. Delivery statuses come from the webhook and never move backwards.

### Tenant marketing campaigns (Messaging and health page)

- Tenants (business owners only) send WhatsApp offers to their own customers from **Koowner's one WhatsApp number**; Koowner reviews every campaign and the tenant **pays per campaign** after approval. Code: [src/services/campaign.service.ts](src/services/campaign.service.ts) (audience, checks, pricing, tenant and review actions, webhook hooks), [src/services/campaign-sender.service.ts](src/services/campaign-sender.service.ts), [src/services/messaging-health.service.ts](src/services/messaging-health.service.ts) (overview, tenant health, costs), constants in [src/constants/campaigns.ts](src/constants/campaigns.ts).
- Routes: tenant app `/api/v1/marketing` (`authorizeRoles("ADMIN")`); super admin `/super-admin/messaging/overview`, `/campaigns...`, `/tenant-health...`, `/costs...` (area MESSAGING; `mark-paid` needs BILLING EDIT; pause / resume and cancel need FULL). The older messaging routes are unchanged.
- Flow: DRAFT -> submit (counts the audience, creates a MARKETING `MessageTemplate` with `adminId` set and submits it to Meta) -> PENDING_REVIEW -> approve (price fixed: `MessagingSettings.campaignPricePerMessage` x recipients, minus `TenantMessagingSettings.creditBalance`, plus GST; a Razorpay link is created when configured) -> AWAITING_PAYMENT -> paid (`payment_link.paid`, routed from `handlePaymentLinkPaid` when the link is not a subscription payment's, or `mark-paid`) -> SCHEDULED -> the campaign job (every minute, `RUN_JOBS`) sends at `sendAt` -> SENT. Rejected campaigns are edited and resubmitted.
- Only customers with `Customer.whatsappOptIn` are sent to. A STOP reply (incoming `messages` webhook) or Meta error 131050 opts them out and writes `MarketingOptOut`.
- Money: never send more than was paid for. Unsent messages and messages WhatsApp later reports FAILED become tenant credit (before GST), used on the next approval; cancelling a paid campaign credits `grossAmount`. No GST invoice is issued for campaign payments yet.
- Checks (live, not stored as truth): opted-in audience, opt-out line (`STOP` in the text or footer), template APPROVED, within the tenant's daily limit, quality not LOW, marketing not paused. Quality GREEN / MEDIUM / LOW comes from failed and opted-out shares over 30 days. Pausing is manual; `approvalMode: AUTO_IF_CHECKS_PASS` lets a tenant's passing campaigns skip review.
- Campaign templates (`adminId` not null) are hidden from the system template list.

### Support tickets

- [src/services/ticket.service.ts](src/services/ticket.service.ts). Staff queue `/super-admin/tickets` (area TICKETS); tenant side `/support/tickets` (ADMIN sees all the business's tickets, MANAGER the branch's plus their own, EMPLOYEE their own).
- First-reply SLA by priority (URGENT 2 h, HIGH 8 h, NORMAL 24 h, LOW 72 h). A public staff reply sets WAITING_ON_CUSTOMER and notifies the requester (e-mail + WhatsApp TICKET_REPLY); internal notes are never returned to the tenant, where staff appear as "Koowner Support". The job closes SOLVED tickets after 5 days.

### Dashboard and onboarding

- [src/services/dashboard.service.ts](src/services/dashboard.service.ts) (area DASHBOARD) rebuilds MRR at any point in time from the paid subscription rows (before tax, yearly = price / 12), so history needs no snapshots. At-risk scoring combines past due, recent expiry, failing autopay, ending trials, inactive owners, support issues and message failures.
- [src/services/onboarding.service.ts](src/services/onboarding.service.ts) (area TENANTS) derives each tenant's stage (SIGNED_UP > LOGGED_IN > SET_UP > FIRST_BILL > ACTIVE) from their data; nothing is stored except `OnboardingNudge` rows.

### Danger zone (tenants)

- [src/services/tenant-danger.service.ts](src/services/tenant-danger.service.ts), routes on the tenants router, TENANTS FULL.
- **View as tenant**: a 15-minute access token for the owner with `impersonatorId`, backed by a `RefreshToken` row and an `ImpersonationSession`. `authenticate` refuses every non-GET request on such a token ("View as tenant is read-only") and `/auth/me` returns `impersonatedBy`.
- **Export** returns everything stored for the tenant as JSON (no passwords, internal ticket notes or staff notes).
- **Delete** is a soft, anonymising delete: subscriptions cancelled, autopay and links cancelled, users DISABLED with e-mail rewritten to `deleted+<id>@deleted.koowner.invalid` and phone cleared, sessions revoked, branches SUSPENDED and soft-deleted. Payments and invoices are kept.

The two PDFs in `docs/` were printed from HTML that is not in the repo; to change one, rebuild it from HTML (headless Edge or Chrome `--print-to-pdf`).

[docs/super-admin-operations-api.pdf](docs/super-admin-operations-api.pdf) is the frontend-facing guide to the Razorpay, reminder, dashboard, onboarding, ticket, messaging, system and danger-zone APIs and the tenant login. Update it if you change them.

### Gotchas

- ESM with `NodeNext` resolution: relative imports in `.ts` files **must use the `.js` extension**.
- [src/routes/super-admin.admin.routes.ts](src/routes/super-admin.admin.routes.ts) (`/super-admin/admins`) mounts the admin and branch routes on one router, so `/:branchId` shadows `/:adminId` and the admin update, suspend and activate routes are never reached. The frontend uses these URLs, so do not change them. The working replacements are in [src/routes/super-admin.tenant.routes.ts](src/routes/super-admin.tenant.routes.ts), under `/api/v1/super-admin/tenants`. Branch routes there are `/tenants/branches/:branchId/...` and are registered before `/:adminId`, as are `/summary`, `/cities`, `/export` and `/impersonations/:id/end`. On the messaging router, `/campaigns/reject-reasons`, `/campaigns/export`, `/campaigns/approve-passed` and `/tenant-health/export` come before their `/:id` routes. Keep that order when you add routes. Subscription changes on that router use the BILLING permission area; everything else uses TENANTS.
- Query parameters validated with Zod use the helpers in [src/schemas/common.schema.ts](src/schemas/common.schema.ts), which treat an empty string as "not provided" and coerce numbers and dates.
- Some models use soft delete (`deletedAt`). Repository queries filter on `deletedAt: null`.
- The pino logger redacts `password`, tokens, and the authorization and cookie headers. In development it uses `pino-pretty`.
- `.claude/skills/` (mirrored in `.agents/skills/` and `.windsurf/skills/`) holds Prisma 7 reference skills, which are useful for CLI and client API questions.
