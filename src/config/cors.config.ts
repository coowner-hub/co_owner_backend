
import type { Request } from "express";
import cors, { type CorsOptions } from "cors";
import envConfig from "./env.config.js";
import ForbiddenError from "../utils/errors/forbidden-error.js";

// Frontends allowed to call the API from another origin.
const allowedOrigins = [
  envConfig.CLIENT_URL,
  envConfig.PRODUCTION_CLIENT_URL,
  envConfig.FRONTEND_URL
].filter((origin): origin is string => Boolean(origin));

// A page served by this API calling this API (e.g. Swagger UI "Try it out" at
// /api/docs) is not cross-origin, so it is always allowed. The Host header is
// set by the browser and cannot be forged by page scripts.
const isSameOrigin = (origin: string, req: Request): boolean => {
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
};

const baseOptions: CorsOptions = {
  methods: [
    "GET",
    "POST",
    "PUT",
    "PATCH",
    "DELETE",
    "OPTIONS",
  ],

  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "Accept",
    "Origin",
    "X-Requested-With",
  ],

  exposedHeaders: [
    "Content-Length",
    "Content-Type",
  ],

  credentials: true,

  optionsSuccessStatus: 204,

  maxAge: 86400,
};

export default cors<Request>((req, callback) => {
  const origin = req.headers.origin;

  // Allow requests without an Origin header (e.g. Postman, server-to-server).
  if (!origin || allowedOrigins.includes(origin) || isSameOrigin(origin, req)) {
    return callback(null, { ...baseOptions, origin: true });
  }

  // 403 with a clear message instead of a generic 500.
  return callback(new ForbiddenError(`Origin ${origin} is not allowed by CORS`));
});
