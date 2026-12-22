-- Step 4: tenant management. Additive only: plan-change fields on Subscription, TenantNote.

-- CreateEnum
CREATE TYPE "SubscriptionChangeType" AS ENUM ('NEW', 'TRIAL_CONVERSION', 'UPGRADE', 'DOWNGRADE', 'CYCLE_CHANGE', 'RENEWAL');

-- AlterTable
ALTER TABLE "Subscription" ADD COLUMN     "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "changeType" "SubscriptionChangeType" NOT NULL DEFAULT 'NEW',
ADD COLUMN     "previousSubscriptionId" TEXT,
ADD COLUMN     "prorationCredit" DECIMAL(10,2),
ADD COLUMN     "scheduledBillingCycle" "BillingCycle",
ADD COLUMN     "scheduledPlanId" TEXT;

-- CreateTable
CREATE TABLE "TenantNote" (
    "id" TEXT NOT NULL,
    "adminId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TenantNote_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TenantNote_adminId_createdAt_idx" ON "TenantNote"("adminId", "createdAt");

-- CreateIndex
CREATE INDEX "Subscription_previousSubscriptionId_idx" ON "Subscription"("previousSubscriptionId");

-- AddForeignKey
ALTER TABLE "TenantNote" ADD CONSTRAINT "TenantNote_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenantNote" ADD CONSTRAINT "TenantNote_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_previousSubscriptionId_fkey" FOREIGN KEY ("previousSubscriptionId") REFERENCES "Subscription"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_scheduledPlanId_fkey" FOREIGN KEY ("scheduledPlanId") REFERENCES "Plan"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- A scheduled change is to a paid cycle, never to a trial.
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_scheduledBillingCycle_check" CHECK ("scheduledBillingCycle" IS NULL OR "scheduledBillingCycle" <> 'TRIAL');
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_scheduled_pair_check" CHECK (("scheduledPlanId" IS NULL) = ("scheduledBillingCycle" IS NULL));
