import dotenv from "dotenv";

dotenv.config();

const requiredEnv = (key: string): string => {
  const value = process.env[key];

  if (!value) {
    throw new Error(`Missing environment variable: ${key}`);
  }

  return value;
};

const envConfig = {
  PORT: Number(process.env.PORT) || 8000,
  NODE_ENV: process.env.NODE_ENV || "development",

  DATABASE_URL: requiredEnv("DATABASE_URL"),

//   REDIS_URL: requiredEnv("REDIS_URL"),

  JWT_ACCESS_SECRET: requiredEnv("JWT_ACCESS_SECRET"),
  JWT_REFRESH_SECRET: requiredEnv("JWT_REFRESH_SECRET"),

  SMTP_HOST: requiredEnv("SMTP_HOST"),
  SMTP_PORT: Number(requiredEnv("SMTP_PORT")),
  SMTP_USER: requiredEnv("SMTP_USER"),
  SMTP_PASS: requiredEnv("SMTP_PASS"),
  MAIL_FROM: requiredEnv("MAIL_FROM"),
  FRONTEND_URL: requiredEnv("FRONTEND_URL"),
  CLIENT_URL: requiredEnv("CLIENT_URL"),
  PRODUCTION_CLIENT_URL: requiredEnv("PRODUCTION_CLIENT_URL"),

  // Swagger UI at /api/docs: on outside production, opt-in in production.
  ENABLE_API_DOCS:
    process.env.ENABLE_API_DOCS !== undefined
      ? process.env.ENABLE_API_DOCS === "true"
      : (process.env.NODE_ENV || "development") !== "production",
};

export default envConfig;
