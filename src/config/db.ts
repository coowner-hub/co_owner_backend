
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../generated/prisma/client.js";

import envConfig from "./env.config.js";
import logger from "./logger.js";

// Create PostgreSQL adapter
const adapter = new PrismaPg({
  connectionString: envConfig.DATABASE_URL,
   ssl: {
    rejectUnauthorized: false,
  },
});

// Create Prisma Client
const prisma = new PrismaClient({
  adapter,
});

// Connect to PostgreSQL
export const connectDatabase = async (): Promise<void> => {
  try {
    await prisma.$connect();

    logger.info("PostgreSQL connected successfully!");
  } catch (error) {
    logger.error(
      { err: error },
      "Failed to connect to PostgreSQL"
    );

    throw error;
  }
};

// Disconnect from PostgreSQL
export const disconnectDatabase = async (): Promise<void> => {
  try {
    await prisma.$disconnect();

    logger.info("PostgreSQL disconnected successfully!");
  } catch (error) {
    logger.error(
      { err: error },
      "Failed to disconnect from PostgreSQL"
    );

    throw error;
  }
};

export default prisma;
