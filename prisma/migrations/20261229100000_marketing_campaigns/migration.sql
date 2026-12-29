-- CreateEnum
CREATE TYPE "CampaignStatus" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'REJECTED', 'AWAITING_PAYMENT', 'SCHEDULED', 'SENDING', 'SENT', 'CANCELLED', 'FAILED');

-- CreateEnum
CREATE TYPE "CampaignAudience" AS ENUM ('ALL_OPTED_IN', 'INACTIVE', 'BIRTHDAYS_THIS_WEEK', 'FREQUENT', 'NEW_CUSTOMERS');

-- CreateEnum
CREATE TYPE "CampaignPaymentStatus" AS ENUM ('NOT_REQUIRED', 'PENDING', 'PAID');

-- CreateEnum
CREATE TYPE "MarketingStatus" AS ENUM ('ACTIVE', 'PAUSED');

-- CreateEnum
CREATE TYPE "CampaignApprovalMode" AS ENUM ('EVERY_CAMPAIGN', 'AUTO_IF_CHECKS_PASS');

-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "whatsappOptIn" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "whatsappOptInAt" TIMESTAMP(3),
ADD COLUMN     "whatsappOptOutAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "MessageLog" ADD COLUMN     "campaignId" TEXT,
ADD COLUMN     "customerId" TEXT;

-- AlterTable
ALTER TABLE "MessageTemplate" ADD COLUMN     "adminId" TEXT;

-- AlterTable
ALTER TABLE "MessagingSettings" ADD COLUMN     "campaignPricePerMessage" DECIMAL(10,2) NOT NULL DEFAULT 1.00,
ADD COLUMN     "defaultDailyLimit" INTEGER NOT NULL DEFAULT 200,
ADD COLUMN     "deliveryTarget" DECIMAL(5,2) NOT NULL DEFAULT 97;

-- CreateTable
CREATE TABLE "TenantMessagingSettings" (
    "adminId" TEXT NOT NULL,
    "marketingStatus" "MarketingStatus" NOT NULL DEFAULT 'ACTIVE',
    "pausedReason" TEXT,
    "pausedAt" TIMESTAMP(3),
    "pausedById" TEXT,
    "dailyLimit" INTEGER,
    "approvalMode" "CampaignApprovalMode" NOT NULL DEFAULT 'EVERY_CAMPAIGN',
    "creditBalance" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TenantMessagingSettings_pkey" PRIMARY KEY ("adminId")
);

-- CreateTable
CREATE TABLE "MarketingCampaign" (
    "id" TEXT NOT NULL,
    "adminId" TEXT NOT NULL,
    "branchId" TEXT,
    "name" TEXT NOT NULL,
    "messageText" TEXT NOT NULL,
    "footerText" TEXT,
    "offer" TEXT,
    "audience" "CampaignAudience" NOT NULL,
    "audienceDays" INTEGER,
    "audienceMinVisits" INTEGER,
    "sendAt" TIMESTAMP(3) NOT NULL,
    "status" "CampaignStatus" NOT NULL DEFAULT 'DRAFT',
    "templateId" TEXT,
    "recipientCount" INTEGER NOT NULL DEFAULT 0,
    "checks" JSONB,
    "pricePerMessage" DECIMAL(10,2),
    "grossAmount" DECIMAL(10,2),
    "creditApplied" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "taxableAmount" DECIMAL(10,2),
    "taxAmount" DECIMAL(10,2),
    "totalAmount" DECIMAL(10,2),
    "paymentStatus" "CampaignPaymentStatus" NOT NULL DEFAULT 'NOT_REQUIRED',
    "paymentMethod" "PaymentMethod",
    "paymentReference" TEXT,
    "gatewayLinkId" TEXT,
    "gatewayLinkUrl" TEXT,
    "gatewayPaymentId" TEXT,
    "paidAt" TIMESTAMP(3),
    "markedPaidById" TEXT,
    "submittedAt" TIMESTAMP(3),
    "reviewedAt" TIMESTAMP(3),
    "reviewedById" TEXT,
    "rejectionReason" TEXT,
    "reviewNote" TEXT,
    "autoApproved" BOOLEAN NOT NULL DEFAULT false,
    "sendingStartedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "sentCount" INTEGER NOT NULL DEFAULT 0,
    "skippedCount" INTEGER NOT NULL DEFAULT 0,
    "creditIssued" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "holdReason" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketingCampaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketingOptOut" (
    "id" TEXT NOT NULL,
    "adminId" TEXT NOT NULL,
    "customerId" TEXT,
    "phone" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "campaignId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketingOptOut_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MarketingCampaign_gatewayLinkId_key" ON "MarketingCampaign"("gatewayLinkId");

-- CreateIndex
CREATE UNIQUE INDEX "MarketingCampaign_gatewayPaymentId_key" ON "MarketingCampaign"("gatewayPaymentId");

-- CreateIndex
CREATE INDEX "MarketingCampaign_status_submittedAt_idx" ON "MarketingCampaign"("status", "submittedAt");

-- CreateIndex
CREATE INDEX "MarketingCampaign_adminId_createdAt_idx" ON "MarketingCampaign"("adminId", "createdAt");

-- CreateIndex
CREATE INDEX "MarketingCampaign_status_sendAt_idx" ON "MarketingCampaign"("status", "sendAt");

-- CreateIndex
CREATE INDEX "MarketingOptOut_adminId_createdAt_idx" ON "MarketingOptOut"("adminId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "MessageLog_campaignId_customerId_key" ON "MessageLog"("campaignId", "customerId");

-- CreateIndex
CREATE INDEX "MessageTemplate_adminId_idx" ON "MessageTemplate"("adminId");

-- AddForeignKey
ALTER TABLE "MessageTemplate" ADD CONSTRAINT "MessageTemplate_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageLog" ADD CONSTRAINT "MessageLog_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "MarketingCampaign"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageLog" ADD CONSTRAINT "MessageLog_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenantMessagingSettings" ADD CONSTRAINT "TenantMessagingSettings_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenantMessagingSettings" ADD CONSTRAINT "TenantMessagingSettings_pausedById_fkey" FOREIGN KEY ("pausedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingCampaign" ADD CONSTRAINT "MarketingCampaign_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingCampaign" ADD CONSTRAINT "MarketingCampaign_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingCampaign" ADD CONSTRAINT "MarketingCampaign_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "MessageTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingCampaign" ADD CONSTRAINT "MarketingCampaign_markedPaidById_fkey" FOREIGN KEY ("markedPaidById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingCampaign" ADD CONSTRAINT "MarketingCampaign_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingCampaign" ADD CONSTRAINT "MarketingCampaign_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingOptOut" ADD CONSTRAINT "MarketingOptOut_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingOptOut" ADD CONSTRAINT "MarketingOptOut_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketingOptOut" ADD CONSTRAINT "MarketingOptOut_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "MarketingCampaign"("id") ON DELETE SET NULL ON UPDATE CASCADE;

