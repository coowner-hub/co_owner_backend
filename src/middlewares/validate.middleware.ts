
import { Request, Response, NextFunction, RequestHandler } from "express";
import { ZodSchema } from "zod";
import { ValidationError } from "../utils/errors/index.js";

type ValidationSchemas = {
  body?: ZodSchema;
  params?: ZodSchema;
  query?: ZodSchema;
};

const validate = (schemas:  ValidationSchemas): RequestHandler => {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      if (schemas.body) {
        req.body = schemas.body.parse(req.body);
      }

      if (schemas.params) {
        schemas.params.parse(req.params);
      }

      if (schemas.query) {
        // req.query is a getter with no setter, so the parsed value
        // has to be stored as an own property.
        Object.defineProperty(req, "query", {
          configurable: true,
          enumerable: true,
          writable: true,
          value: schemas.query.parse(req.query),
        });
      }

      next();
    } catch (error) {
      if (error instanceof Error && error.name === "ZodError") {
        const zodError = error as unknown as {
          issues: Array<{
            path: PropertyKey[];
            message: string;
          }>;
        };

        const errors = zodError.issues.map((issue) => ({
          field: issue.path.join("."),
          message: issue.message,
        }));

        next(new ValidationError("Request validation failed", errors));
        return;
      }

      next(error);
    }
  };
};

export default validate;
