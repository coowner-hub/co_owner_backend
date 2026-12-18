-- Industries replace the BusinessType enum; feature flags per plan and industry.
-- Existing tenants keep their business type: each enum value becomes an Industry
-- row with the same code, and AdminProfile.industryId points to it.

-- ---------------------------------------------------------------------------
-- Industry
-- ---------------------------------------------------------------------------
CREATE TABLE "Industry" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "terminology" JSONB NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Industry_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Industry_code_key" ON "Industry"("code");

-- One row per old BusinessType value.
INSERT INTO "Industry" ("id", "code", "name", "terminology", "sortOrder", "updatedAt") VALUES
  (gen_random_uuid()::text, 'SALON',        'Salon',        '{"customer":"Client","appointment":"Appointment","staff":"Stylist"}',      1, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'SPA',          'Spa',          '{"customer":"Guest","appointment":"Booking","staff":"Therapist"}',         2, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'NAIL_STUDIO',  'Nail studio',  '{"customer":"Client","appointment":"Appointment","staff":"Nail artist"}',   3, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'BARBERSHOP',   'Barbershop',   '{"customer":"Client","appointment":"Appointment","staff":"Barber"}',       4, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'LAUNDRY',      'Laundry',      '{"customer":"Customer","appointment":"Order","staff":"Staff"}',            5, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'DRY_CLEANING', 'Dry cleaning', '{"customer":"Customer","appointment":"Order","staff":"Staff"}',            6, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'OTHER',        'Other',        '{"customer":"Customer","appointment":"Appointment","staff":"Staff"}',      99, CURRENT_TIMESTAMP);

-- ---------------------------------------------------------------------------
-- AdminProfile.businessType -> industryId
-- ---------------------------------------------------------------------------
ALTER TABLE "AdminProfile" ADD COLUMN "industryId" TEXT;

UPDATE "AdminProfile" ap
SET "industryId" = i."id"
FROM "Industry" i
WHERE i."code" = ap."businessType"::text;

ALTER TABLE "AdminProfile" ALTER COLUMN "industryId" SET NOT NULL;
ALTER TABLE "AdminProfile" DROP COLUMN "businessType";
DROP TYPE "BusinessType";

CREATE INDEX "AdminProfile_industryId_idx" ON "AdminProfile"("industryId");
ALTER TABLE "AdminProfile" ADD CONSTRAINT "AdminProfile_industryId_fkey" FOREIGN KEY ("industryId") REFERENCES "Industry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Feature flags
-- ---------------------------------------------------------------------------
CREATE TYPE "FlagScope" AS ENUM ('PLAN', 'INDUSTRY');

CREATE TABLE "FeatureFlag" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "defaultEnabled" BOOLEAN NOT NULL DEFAULT false,
    "rolloutPercent" INTEGER NOT NULL DEFAULT 100,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeatureFlag_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "FeatureFlag_rolloutPercent_range" CHECK ("rolloutPercent" BETWEEN 0 AND 100)
);

CREATE UNIQUE INDEX "FeatureFlag_key_key" ON "FeatureFlag"("key");

CREATE TABLE "FeatureFlagRule" (
    "id" TEXT NOT NULL,
    "flagId" TEXT NOT NULL,
    "scope" "FlagScope" NOT NULL,
    "planId" TEXT,
    "industryId" TEXT,
    "enabled" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeatureFlagRule_pkey" PRIMARY KEY ("id"),
    -- exactly one target, matching the scope
    CONSTRAINT "FeatureFlagRule_scope_target" CHECK (
      ("scope" = 'PLAN' AND "planId" IS NOT NULL AND "industryId" IS NULL) OR
      ("scope" = 'INDUSTRY' AND "industryId" IS NOT NULL AND "planId" IS NULL)
    )
);

CREATE UNIQUE INDEX "FeatureFlagRule_flagId_planId_key" ON "FeatureFlagRule"("flagId", "planId");
CREATE UNIQUE INDEX "FeatureFlagRule_flagId_industryId_key" ON "FeatureFlagRule"("flagId", "industryId");

ALTER TABLE "FeatureFlagRule" ADD CONSTRAINT "FeatureFlagRule_flagId_fkey" FOREIGN KEY ("flagId") REFERENCES "FeatureFlag"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FeatureFlagRule" ADD CONSTRAINT "FeatureFlagRule_planId_fkey" FOREIGN KEY ("planId") REFERENCES "Plan"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FeatureFlagRule" ADD CONSTRAINT "FeatureFlagRule_industryId_fkey" FOREIGN KEY ("industryId") REFERENCES "Industry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "TenantFeatureOverride" (
    "id" TEXT NOT NULL,
    "flagId" TEXT NOT NULL,
    "adminId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TenantFeatureOverride_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TenantFeatureOverride_flagId_adminId_key" ON "TenantFeatureOverride"("flagId", "adminId");
CREATE INDEX "TenantFeatureOverride_adminId_idx" ON "TenantFeatureOverride"("adminId");

ALTER TABLE "TenantFeatureOverride" ADD CONSTRAINT "TenantFeatureOverride_flagId_fkey" FOREIGN KEY ("flagId") REFERENCES "FeatureFlag"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TenantFeatureOverride" ADD CONSTRAINT "TenantFeatureOverride_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
