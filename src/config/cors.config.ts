
import cors, { type CorsOptions } from "cors";
import envConfig from "./env.config.js";

const allowedOrigins = [
  envConfig.CLIENT_URL,
  envConfig.PRODUCTION_CLIENT_URL,
  // The API's own origin, so Swagger UI "Try it out" works locally.
  ...(envConfig.NODE_ENV !== "production"
    ? [`http://localhost:${envConfig.PORT}`, `http://127.0.0.1:${envConfig.PORT}`]
    : []),
].filter((origin): origin is string => Boolean(origin));

const corsOptions: CorsOptions = {
  origin: (origin, callback) => {
    // Allow requests without an Origin header (e.g. Postman, server-to-server).
    if (!origin) {
      return callback(null, true);
    }

    if (allowedOrigins.includes(origin)) {
      return callback(null, true);
    }

    return callback(new Error("Not allowed by CORS"));
  },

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

export default cors(corsOptions);
