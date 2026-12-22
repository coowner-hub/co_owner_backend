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
import staffRouter from "./routes/super-admin.staff.routes.js";
import auditLogRouter from "./routes/audit-log.routes.js";
import { planRouter, trialSettingsRouter } from "./routes/plan.routes.js";
import industryRouter from "./routes/industry.routes.js";
import featureFlagRouter from "./routes/feature-flag.routes.js";
import tenantRouter from "./routes/super-admin.tenant.routes.js";
import billingRouter from "./routes/billing.routes.js";
import { startTrialExpiryJob, stopTrialExpiryJob } from "./jobs/trial-expiry.job.js";
import swaggerUi from "swagger-ui-express";
import { buildOpenApiDocument } from "./docs/openapi.js";
import corsConfig from "./config/cors.config.js";
import HttpStatus from "./constants/http-status.js";


// connectDatabase()
const app = express();

// Behind one proxy (Render): use X-Forwarded-For for req.ip, so audit logs
// record the client's IP rather than the proxy's.
app.set("trust proxy", 1);


// logger rigister 
app.use(corsConfig)
app.use(requestLogger)

//middlewares 
app.use(cookieParser())
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.get("/",(_req : Request,res :Response)=>{
    res.status(HttpStatus.OK).json({
        success: true,
        message: "Welcome to the API!",
        data: {
            name: "ko owner",
            version: "1.0.0",
            status: "Running",
            environment: process.env.NODE_ENV || "development",
        },
        timestamp: new Date().toISOString(),
    });
})

// API docs (Swagger UI). See src/docs/openapi.ts.
if (envConfig.ENABLE_API_DOCS) {
  const openApiDocument = buildOpenApiDocument();

  app.get("/api/docs.json", (_req: Request, res: Response) => {
    res.json(openApiDocument);
  });

  app.use(
    "/api/docs",
    swaggerUi.serve,
    swaggerUi.setup(openApiDocument, {
      customSiteTitle: "Koowner API docs",
      swaggerOptions: { persistAuthorization: true },
    })
  );
}

// Routes

app.use("/api/v1/health", healthRouter);

app.use("/api/v1/auth", authRouter);

//TODO : admin creation 
app.use("/api/v1/super-admin/admins", adminRouter);

//TODO : payments 
app.use("/api/v1/super-admin/payments", paymentRouter);

// TODO : geting available business types 

app.use("/api/v1/super-admin/business-types", businessTypeRouter);

// Platform staff and roles
app.use("/api/v1/super-admin/staff", staffRouter);

// Audit log (read-only)
app.use("/api/v1/super-admin/audit-logs", auditLogRouter);

// Plans and free trial
app.use("/api/v1/super-admin/plans", planRouter);
app.use("/api/v1/super-admin/trial-settings", trialSettingsRouter);

// Industry packs and the feature-flag matrix
app.use("/api/v1/super-admin/industries", industryRouter);
app.use("/api/v1/super-admin/feature-flags", featureFlagRouter);

// Tenants, their branches and branch subscriptions (replaces the legacy /admins routes)
app.use("/api/v1/super-admin/tenants", tenantRouter);

// Billing and collections (invoices, refunds, dues, reminders)
app.use("/api/v1/super-admin/billing", billingRouter);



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

    // Background jobs
    startTrialExpiryJob();

    // Graceful shutdown
    const shutdown = async (signal: string): Promise<void> => {
      logger.info(`${signal} received. Shutting down...`);

      stopTrialExpiryJob();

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