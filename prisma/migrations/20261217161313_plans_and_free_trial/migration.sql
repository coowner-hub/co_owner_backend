-- Plans: from duration-based plans (price per N months) to tiered plans
-- with a monthly and an optional yearly price, limits, and a free trial.
-- Existing rows are converted, not dropped.

-- CreateEnum
CREATE TYPE "BillingCycle" AS ENUM ('MONTHLY', 'YEARLY', 'TRIAL');

-- AlterEnum
ALTER TYPE "SubscriptionStatus" ADD VALUE 'TRIAL';

-- ---------------------------------------------------------------------------
-- Plan
-- ---------------------------------------------------------------------------
ALTER TABLE "Plan"
ADD COLUMN "monthlyPrice" DECIMAL(10,2),
ADD COLUMN "yearlyPrice" DECIMAL(10,2),
ADD COLUMN "maxStaffSeats" INTEGER,
ADD COLUMN "maxBillsPerMonth" INTEGER,
ADD COLUMN "maxMessagesPerMonth" INTEGER,
ADD COLUMN "storageLimitMb" INTEGER,
ADD COLUMN "highlights" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "isPopular" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "sortOrder" INTEGER NOT NULL DEFAULT 0;

-- Convert old duration plans: monthly price = price / months;
-- a 12-month plan keeps its price as the yearly price.
UPDATE "Plan" SET
  "monthlyPrice" = ROUND("price" / GREATEST("durationMonths", 1), 2),
  "yearlyPrice" = CASE WHEN "durationMonths" = 12 THEN "price" ELSE NULL END,
  "maxStaffSeats" = "maxEmployees",
  "sortOrder" = "durationMonths",
  "highlights" = ARRAY[]::TEXT[];

ALTER TABLE "Plan" ALTER COLUMN "monthlyPrice" SET NOT NULL;

-- ---------------------------------------------------------------------------
-- Subscription
-- ---------------------------------------------------------------------------
ALTER TABLE "Subscription"
ADD COLUMN "billingCycle" "BillingCycle" NOT NULL DEFAULT 'MONTHLY',
ADD COLUMN "maxStaffSeats" INTEGER,
ADD COLUMN "maxBillsPerMonth" INTEGER,
ADD COLUMN "maxMessagesPerMonth" INTEGER,
ADD COLUMN "storageLimitMb" INTEGER;

UPDATE "Subscription" s SET
  "billingCycle" = CASE WHEN p."durationMonths" = 12 THEN 'YEARLY'::"BillingCycle" ELSE 'MONTHLY'::"BillingCycle" END,
  "maxStaffSeats" = s."maxEmployees"
FROM "Plan" p
WHERE p."id" = s."planId";

-- Drop the old columns now that their data is copied.
ALTER TABLE "Plan" DROP COLUMN "durationMonths", DROP COLUMN "maxEmployees", DROP COLUMN "price";
ALTER TABLE "Subscription" DROP COLUMN "maxEmployees";

-- ---------------------------------------------------------------------------
-- TrialSettings (single row, id = 1)
-- ---------------------------------------------------------------------------
CREATE TABLE "TrialSettings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "isEnabled" BOOLEAN NOT NULL DEFAULT false,
    "trialDays" INTEGER NOT NULL DEFAULT 15,
    "planId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TrialSettings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "TrialSettings_single_row" CHECK ("id" = 1),
    CONSTRAINT "TrialSettings_trialDays_positive" CHECK ("trialDays" > 0)
);

ALTER TABLE "TrialSettings" ADD CONSTRAINT "TrialSettings_planId_fkey" FOREIGN KEY ("planId") REFERENCES "Plan"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Trial starts disabled until the super admin chooses a plan and length.
INSERT INTO "TrialSettings" ("id", "isEnabled", "trialDays", "updatedAt") VALUES (1, false, 15, CURRENT_TIMESTAMP);
