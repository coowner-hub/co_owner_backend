// prisma/seed.ts
// Creates the first SUPER_ADMIN and the default subscription plans.
// Safe to run more than once (upsert), and it never overwrites an existing password.

import "dotenv/config";

import { PrismaPg } from "@prisma/adapter-pg";
import { PlatformRole, PrismaClient, Role } from "../generated/prisma/client.js";
import bcrypt from "bcryptjs";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is not configured");
}

const adapter = new PrismaPg({
  connectionString,
   ssl: {
    rejectUnauthorized: false,
  },
});

const prisma = new PrismaClient({
  adapter,
});

async function main(): Promise<void> {
  const email = process.env.SUPER_ADMIN_EMAIL;
  const password = process.env.SUPER_ADMIN_PASSWORD;
  const name = process.env.SUPER_ADMIN_NAME ?? "Ko Owner Super Admin";

  if (!email || !password) {
    throw new Error(
      "Set SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD in your .env file"
    );
  }

  // Hash password
  const passwordHash = await bcrypt.hash(password, 12);


  // Create first SUPER_ADMIN if it doesn't already exist
  await prisma.user.upsert({
    where: { email },
    update: {},
    create: {
      name,
      email,
      passwordHash,
      role: Role.SUPER_ADMIN,
      platformRole: PlatformRole.SUPER_ADMIN,
      mustChangePassword: true,
    },
  });

  // Default plans (per branch). Super admins edit these, or add more, from the
  // admin panel; the seed only creates missing ones and never overwrites.
  // Yearly price = 10 x monthly (2 months free). Limits: null = unlimited.
  const plans = [
    {
      code: "STARTER",
      name: "Starter",
      monthlyPrice: 499,
      yearlyPrice: 4990,
      maxStaffSeats: 5,
      maxBillsPerMonth: 500,
      maxMessagesPerMonth: 1000,
      storageLimitMb: 5 * 1024,
      highlights: ["500 bills / month", "1,000 WhatsApp messages", "5 staff seats"],
      sortOrder: 1,
    },
    {
      code: "GROWTH",
      name: "Growth",
      monthlyPrice: 1499,
      yearlyPrice: 14990,
      maxStaffSeats: 15,
      maxBillsPerMonth: null,
      maxMessagesPerMonth: 5000,
      storageLimitMb: 20 * 1024,
      highlights: ["Unlimited bills", "5,000 WhatsApp messages", "15 staff seats"],
      isPopular: true,
      sortOrder: 2,
    },
    {
      code: "SCALE",
      name: "Scale",
      monthlyPrice: 3999,
      yearlyPrice: 39990,
      maxStaffSeats: null,
      maxBillsPerMonth: null,
      maxMessagesPerMonth: 20000,
      storageLimitMb: 100 * 1024,
      highlights: ["Unlimited bills and staff", "20,000 WhatsApp messages", "API access, priority support"],
      sortOrder: 3,
    },
  ];

  for (const plan of plans) {
    await prisma.plan.upsert({
      where: { code: plan.code },
      update: {},
      create: plan,
    });
  }

  // Free trial: 15 days on Starter, unless the super admin already configured it.
  const starter = await prisma.plan.findUniqueOrThrow({ where: { code: "STARTER" } });
  const trial = await prisma.trialSettings.findUnique({ where: { id: 1 } });

  if (!trial) {
    await prisma.trialSettings.create({
      data: { id: 1, isEnabled: true, trialDays: 15, planId: starter.id },
    });
  } else if (!trial.planId) {
    await prisma.trialSettings.update({
      where: { id: 1 },
      data: { isEnabled: true, trialDays: 15, planId: starter.id },
    });
  }

  // Industry packs. The migration created the old business types; these add
  // more. Create only: never overwrite what the super admin edited.
  const industries = [
    { code: "CLINIC", name: "Clinic", sortOrder: 7, terminology: { customer: "Patient", appointment: "Visit", staff: "Doctor" } },
    { code: "RETAIL", name: "Retail", sortOrder: 8, terminology: { customer: "Customer", appointment: "Order", staff: "Staff" } },
    { code: "FITNESS", name: "Fitness", sortOrder: 9, terminology: { customer: "Member", appointment: "Class", staff: "Trainer" } },
  ];

  for (const industry of industries) {
    await prisma.industry.upsert({ where: { code: industry.code }, update: {}, create: industry });
  }

  // Feature flags. A flag is on for a branch when BOTH its plan cell and its
  // industry cell are on (a missing cell uses defaultEnabled), so plan-gated
  // flags default to on and switch off for the plans that do not include them.
  // Rules are written only when the flag is created here.
  const flags: {
    key: string;
    name: string;
    description: string;
    defaultEnabled: boolean;
    planRules?: Record<string, boolean>;
    industryRules?: Record<string, boolean>;
  }[] = [
    {
      key: "APPOINTMENTS",
      name: "Appointments",
      description: "Booking calendar and appointment reminders",
      defaultEnabled: true,
      industryRules: { LAUNDRY: false, DRY_CLEANING: false, RETAIL: false },
    },
    {
      key: "INVENTORY",
      name: "Inventory",
      description: "Products, stock and stock movements",
      defaultEnabled: true,
    },
    {
      key: "WHATSAPP_CAMPAIGNS",
      name: "WhatsApp campaigns",
      description: "Bulk WhatsApp offers and win-back campaigns",
      defaultEnabled: true,
      planRules: { STARTER: false },
    },
    {
      key: "MULTI_BRANCH",
      name: "Multi-branch reports",
      description: "Reports that compare and combine branches",
      defaultEnabled: true,
      planRules: { STARTER: false },
    },
    {
      key: "GST_INVOICES",
      name: "GST invoices",
      description: "GST-compliant invoices and tax reports",
      defaultEnabled: true,
    },
  ];

  let createdFlags = 0;

  for (const { planRules = {}, industryRules = {}, ...flag } of flags) {
    if (await prisma.featureFlag.findUnique({ where: { key: flag.key } })) continue;

    const planIds = await prisma.plan.findMany({
      where: { code: { in: Object.keys(planRules) } },
      select: { id: true, code: true },
    });
    const industryIds = await prisma.industry.findMany({
      where: { code: { in: Object.keys(industryRules) } },
      select: { id: true, code: true },
    });

    await prisma.featureFlag.create({
      data: {
        ...flag,
        rules: {
          create: [
            ...planIds.map((plan) => ({ scope: "PLAN" as const, planId: plan.id, enabled: planRules[plan.code]! })),
            ...industryIds.map((industry) => ({
              scope: "INDUSTRY" as const,
              industryId: industry.id,
              enabled: industryRules[industry.code]!,
            })),
          ],
        },
      },
    });

    createdFlags += 1;
  }

  console.log(
    `Seed completed: Super Admin (${email}), ${plans.length} plans, free trial, ` +
      `${industries.length} extra industries, ${createdFlags} new feature flags`
  );
}

main()
  .catch((error: unknown) => {
    console.error("Seed failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
