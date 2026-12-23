import dotenv from "dotenv";

dotenv.config();

const requiredEnv = (key: string): string => {
  const value = process.env[key];

  if (!value) {
    throw new Error(`Missing environment variable: ${key}`);
  }

  return value;
};

const optionalEnv = (key: string): string | null => {
  const value = process.env[key]?.trim();
  return value ? value : null;
};

const envConfig = {
  PORT: Number(process.env.PORT) || 8000,
  NODE_ENV: process.env.NODE_ENV || "development",

  DATABASE_URL: requiredEnv("DATABASE_URL"),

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

  // ---- Optional services. Each feature stays off until its settings are set. ----

  // Run the background subscription job in this process (set false on extra instances).
  RUN_JOBS: process.env.RUN_JOBS !== "false",

  // Razorpay payment links and autopay
  RAZORPAY_KEY_ID: optionalEnv("RAZORPAY_KEY_ID"),
  RAZORPAY_KEY_SECRET: optionalEnv("RAZORPAY_KEY_SECRET"),
  RAZORPAY_WEBHOOK_SECRET: optionalEnv("RAZORPAY_WEBHOOK_SECRET"),
  RAZORPAY_API_URL: process.env.RAZORPAY_API_URL || "https://api.razorpay.com/v1",

  // WhatsApp (Meta Cloud API)
  WHATSAPP_ACCESS_TOKEN: optionalEnv("WHATSAPP_ACCESS_TOKEN"),
  WHATSAPP_PHONE_NUMBER_ID: optionalEnv("WHATSAPP_PHONE_NUMBER_ID"),
  WHATSAPP_BUSINESS_ACCOUNT_ID: optionalEnv("WHATSAPP_BUSINESS_ACCOUNT_ID"),
  WHATSAPP_VERIFY_TOKEN: optionalEnv("WHATSAPP_VERIFY_TOKEN"), // webhook subscription check
  WHATSAPP_APP_SECRET: optionalEnv("WHATSAPP_APP_SECRET"), // webhook signature
  WHATSAPP_API_URL: process.env.WHATSAPP_API_URL || "https://graph.facebook.com/v21.0",

  // Swagger UI at /api/docs: on outside production, opt-in in production.
  ENABLE_API_DOCS:
    process.env.ENABLE_API_DOCS !== undefined
      ? process.env.ENABLE_API_DOCS === "true"
      : (process.env.NODE_ENV || "development") !== "production",
};

export default envConfig;
