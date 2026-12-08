// prisma/seed.ts
// Creates the first SUPER_ADMIN and the default subscription plans.
// Safe to run more than once (upsert), and it never overwrites an existing password.



import "dotenv/config";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, Role } from "../generated/prisma/client";
import bcrypt from "bcryptjs";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is not configured");
}

const adapter = new PrismaPg({
  connectionString,
});

const prisma = new PrismaClient({
  adapter,
});

async function main(): Promise<void> {
  const email = process.env.SUPER_ADMIN_EMAIL;
  const password = process.env.SUPER_ADMIN_PASSWORD;
  const name = process.env.SUPER_ADMIN_NAME ?? "Co Owner Super Admin";

  if (!email || !password) {
    throw new Error(
      "Set SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD in your .env file"
    );
  }

  // Hash password
  const passwordHash = await bcrypt.hash(password, 12);


  console.log("Database:", await prisma.$queryRaw` SELECT current_user, current_database() `);

    console.log("Testing User table access...");

    console.log(
    await prisma.user.count()
    );

  // Create first SUPER_ADMIN if it doesn't already exist
  await prisma.user.upsert({
    where: { email },
    update: {},
    create: {
      name,
      email,
      passwordHash,
      role: Role.SUPER_ADMIN,
      mustChangePassword: true,
    },
  });

  // Default subscription plans
  const plans = [
    {
      code: "MONTHLY_1",
      name: "1 Month",
      durationMonths: 1,
      price: 499,
      maxEmployees: 10,
    },
    {
      code: "MONTHLY_3",
      name: "3 Months",
      durationMonths: 3,
      price: 1299,
      maxEmployees: 10,
    },
    {
      code: "MONTHLY_6",
      name: "6 Months",
      durationMonths: 6,
      price: 1999,
      maxEmployees: 15,
    },
    {
      code: "YEARLY_1",
      name: "1 Year",
      durationMonths: 12,
      price: 4499,
      maxEmployees: 15,
    },
  ];

  for (const plan of plans) {
    await prisma.plan.upsert({
      where: { code: plan.code },
      update: {},
      create: plan,
    });
  }

  console.log(
    `Seed completed: Super Admin (${email}) and ${plans.length} plans`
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
