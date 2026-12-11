-- CreateEnum
CREATE TYPE "BusinessType" AS ENUM ('SALON', 'SPA', 'NAIL_STUDIO', 'LAUNDRY', 'DRY_CLEANING', 'BARBERSHOP', 'OTHER');

-- AlterTable
ALTER TABLE "AdminProfile" ADD COLUMN     "businessType" "BusinessType" NOT NULL DEFAULT 'SALON';
