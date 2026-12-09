
import {pinoHttp} from "pino-http";

import logger from "../config/logger.js";

const requestLogger = pinoHttp({
  logger,

  // Log incoming requests and their responses
  autoLogging: true,

  // Customize request log level
  customLogLevel: (_req, res, err) => {
    if (err || res.statusCode >= 500) {
      return "error";
    }

    if (res.statusCode >= 400) {
      return "warn";
    }

    return "info";
  },
});

export default requestLogger;
