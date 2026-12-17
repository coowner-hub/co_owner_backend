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

  console.log(
    `Seed completed: Super Admin (${email}), ${plans.length} plans, free trial`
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
