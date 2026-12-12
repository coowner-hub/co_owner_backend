import envConfig from "./config/env.config.js";
import express,{Request,Response} from "express";
import cookieParser from "cookie-parser";
import errorMiddleware from "./middlewares/error.middleware.js";
import notFoundMiddleware from "./middlewares/not-found.middleware.js";
import requestLogger from "./middlewares/request-logger.middleware.js";
import logger from "./config/logger.js";

import { connectDatabase ,disconnectDatabase } from "./config/db.js";

import authRouter from "./routes/auth.routes.js"
import healthRouter from "./routes/health.routes.js";
import adminRouter from "./routes/super-admin.admin.routes.js";
import paymentRouter from "./routes/payment.routes.js";
import businessTypeRouter from "./routes/business-type.routes.js";

import cors, { type CorsOptions } from "cors";

// connectDatabase()
const app = express();

const corsOptions: CorsOptions = {
  origin: [
    "http://localhost:4200",
    "https://your-frontend-domain.com",
  ],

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
  ],

  credentials: true,
};

// logger rigister 
app.use(cors(corsOptions))
app.use(requestLogger)

//middlewares 
app.use(cookieParser())
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.get("/",(_req : Request,res :Response)=>{
    res.status(200).json({
        success : true,
        message : "Api Working !"
    })
})

// Routes

app.use("/api/v1/health", healthRouter);

app.use("/api/v1/auth", authRouter);

//TODO : admin creation 
app.use("/api/v1/super-admin/admins", adminRouter);

//TODO : payments 
app.use("/api/v1/super-admin/payments", paymentRouter);

// TODO : geting available business types 

app.use("/api/v1/super-admin/business-types", businessTypeRouter);



// Handle unknown routes
app.use(notFoundMiddleware);

// Global error handler (always last)
app.use(errorMiddleware);



const startServer = async (): Promise<void> => {
  try {
    // Connect PostgreSQL before starting server
    await connectDatabase();

    const server = app.listen(envConfig.PORT, () => {
      logger.info(`Server running on port ${envConfig.PORT}`);
    });

    // Graceful shutdown
    const shutdown = async (signal: string): Promise<void> => {
      logger.info(`${signal} received. Shutting down...`);

      server.close(async () => {
        try {
          await disconnectDatabase();

          logger.info("Server shutdown completed");
          process.exit(0);
        } catch (error) {
          logger.error({ err: error }, "Shutdown failed");
          process.exit(1);
        }
      });
    };

    process.on("SIGTERM", () => void shutdown("SIGTERM"));
    process.on("SIGINT", () => void shutdown("SIGINT"));

  } catch (error) {
    logger.fatal({ err: error }, "Server startup failed");
    process.exit(1);
  }
};

void startServer();