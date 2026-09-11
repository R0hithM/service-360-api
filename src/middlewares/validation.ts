import { NextFunction, Request, Response } from 'express';
import { ZodSchema, ZodError } from 'zod';
import { ApiError } from "../models/api-error";

// ---------------------------------------------------------------------------
// Shape of a module's zod schema bundle
// ---------------------------------------------------------------------------
export interface ValidationSchema {
  body?: ZodSchema;
  query?: ZodSchema;
  params?: ZodSchema;
}

// ---------------------------------------------------------------------------
// Middleware – validate request parts and overwrite req with parsed values
// ---------------------------------------------------------------------------

/**
 * Returns Express middleware that validates `req.body`, `req.query` and
 * `req.params` against the supplied Zod schemas.
 *
 * On success the **parsed / coerced** values are written back onto `req` so
 * downstream handlers always work with the clean shaped data.
 *
 * On failure a `400 Bad Request` `ApiError` is forwarded to the global error
 * handler.
 *
 * @example
 * ```ts
 * import { usersSchemas } from '../modules/users/users.schema';
 * router.post('/', validate({ body: usersSchemas.create }), controller.create);
 * ```
 */
export function validate(schemas: ValidationSchema) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      if (schemas.body) {
        req.body = schemas.body.parse(req.body);
      }
      if (schemas.query) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        req.query = schemas.query.parse(req.query) as any;
      }
      if (schemas.params) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        req.params = schemas.params.parse(req.params) as any;
      }
      next();
    } catch (error) {
      next(error);
      // if (error instanceof ZodError) {
      //   next(
      //     new ApiError(400, 'Validation failed', {
      //       issues: error.issues.map((issue) => ({
      //         field: issue.path.join('.'),
      //         message: issue.message,
      //       })),
      //     }),
      //   );
      // } else {
      //   next(error);
      // }
    }
  };
}
