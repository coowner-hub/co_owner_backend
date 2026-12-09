import prisma from "../config/db.js";

export const getHealthStatus = async () => {
  let database: "connected" | "disconnected" = "connected";

  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    database = "disconnected";
  }

  const isHealthy = database === "connected";

  return {
    status: isHealthy ? "healthy" : "unhealthy",
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
    services: {
      database,
    },
  };
};