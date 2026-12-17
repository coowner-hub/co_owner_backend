-- CreateEnum
CREATE TYPE "PlatformRole" AS ENUM ('SUPER_ADMIN', 'FINANCE', 'SUPPORT', 'READ_ONLY');

-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN     "adminId" TEXT,
ADD COLUMN     "changes" JSONB,
ADD COLUMN     "summary" TEXT,
ADD COLUMN     "targetLabel" TEXT,
ADD COLUMN     "userAgent" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "lastActiveAt" TIMESTAMP(3),
ADD COLUMN     "platformRole" "PlatformRole";

-- CreateIndex
CREATE INDEX "AuditLog_adminId_createdAt_idx" ON "AuditLog"("adminId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_action_createdAt_idx" ON "AuditLog"("action", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill: existing super admins become full-access platform staff.
UPDATE "User" SET "platformRole" = 'SUPER_ADMIN' WHERE "role" = 'SUPER_ADMIN' AND "platformRole" IS NULL;
