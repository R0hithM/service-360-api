import { Application, Request, Response, NextFunction } from "express";
import { QueryFailedError } from "typeorm";
import { ApiError } from "../models/api-error";
import { ZodError } from 'zod';

function extractUniqueViolationMessage(err: unknown): string | null {
  let raw = '';
  let isUnique = false;

  if (err instanceof QueryFailedError) {
    const drv = err.driverError as { code?: string; constraint?: string; detail?: string } | undefined;
    if (drv?.code === '23505') {
      isUnique = true;
      raw = `${drv.constraint || ''} ${drv.detail || ''} ${err.message || ''}`.toLowerCase();
    }
  } else if (err instanceof Error) {
    const msg = err.message || '';
    if (/e11000\s+duplicate\s+key|duplicate\s+key\s+value\s+violates\s+unique\s+constraint/i.test(msg)) {
      isUnique = true;
      raw = msg.toLowerCase();
    }
  }

  if (!isUnique) return null;
  if (raw.includes('mobilenumber') || raw.includes('mobile_number') || raw.includes('mobile')) {
    return 'Mobile number is already registered';
  }
  if (raw.includes('phone')) {
    return 'Phone number already exists';
  }
  if (raw.includes('email')) {
    return 'Email address is already registered';
  }
  if (raw.includes('sku')) {
    return 'SKU already exists';
  }
  if (raw.includes('barcode')) {
    return 'Barcode already exists';
  }
  if (raw.includes('slug')) {
    return 'Organization slug already exists';
  }
  if (raw.includes('code')) {
    return 'Code already exists';
  }
  if (raw.includes('name')) {
    return 'Name already exists';
  }
  return 'A record with these details already exists';
}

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
        return res.status(err.statusCode || 400).json({
          success: false,
          errors: {
            type: err.type,
            message: err.message,
            ...(err.details ? { details: err.details } : {}),
          }
        });
      }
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
              .join(', ')
          }
        });
      }
      const uniqueMessage = extractUniqueViolationMessage(err);
      if (uniqueMessage) {
        return res.status(409).json({
          success: false,
          errors: {
            type: "conflict",
            message: uniqueMessage,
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
