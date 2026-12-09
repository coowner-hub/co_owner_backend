
import pino from "pino";
import envConfig from "./env.config.js";

const isDevelopment = envConfig.NODE_ENV !== "production";

const logger = pino({
  level: isDevelopment ? "debug" : "info",

  // Hide sensitive information from logs
  redact: {
    paths: [
      "password",
      "token",
      "accessToken",
      "refreshToken",
      "req.headers.authorization",
      "req.headers.cookie",
    ],
    censor: "[REDACTED]",
  },

  // Pretty logs in development
  transport: isDevelopment
    ? {
        target: "pino-pretty",
        options: {
          colorize: true,
          translateTime: "SYS:standard",
          ignore: "pid,hostname",
        },
      }
    : undefined,
});

export default logger;
