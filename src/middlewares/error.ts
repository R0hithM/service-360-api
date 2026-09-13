import { Application, Request, Response, NextFunction } from "express";
import { ApiError } from "../models/api-error";
import { ZodError } from 'zod';

export default class ErrorsMiddlewar {
  public static setup(app: Application) {
    //catch 404
    app.use((req, res, next) => {
      res.locals.status = 404;
      next(new Error("Not Found!"));
    });
    //Application errors
    app.use((err: Error, req: Request, res: Response, next: NextFunction) => {
      if (err instanceof ApiError) {
        return res.status(400).json({
          success: false,
          errors: {
            type: err.type,
            message: err.message,
          }
        });
      }
      // TODO: Return errors in proper format for ZodError 
      if (err instanceof ZodError) {
        return res.status(400).json({
          success: false,
          errors: {
            type: "validation",
            message: err.errors
              .map((issue) => {
                const path = issue.path.filter((part) => part !== undefined && `${part}`.length > 0).join('.');
                return path ? `${path}: ${issue.message}` : issue.message;
              })
              .join(', '),
          }
        });
      }
      next(err);
    });

    // Generic errors
    app.use((err: Error, req: Request, res: Response, next: NextFunction) => {
      res.status(res.locals.status || 500).json({
        success: false,
        errors: {
          type: "generic",
          message: err.message
        }
      });
    });

  }
}