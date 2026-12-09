
import { Request, Response, NextFunction } from "express";

import { NotFoundError } from "../utils/errors/index.js";

const notFoundMiddleware = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  next(
    new NotFoundError(
      `Route not found: ${req.method} ${req.originalUrl}`
    )
  );
};

export default notFoundMiddleware;
