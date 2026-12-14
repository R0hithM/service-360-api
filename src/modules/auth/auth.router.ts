import { Router } from 'express';
import { Container } from 'typedi';
import { authMiddleware, JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { AuthController } from './auth.controller';
import { AuthCredentialsError } from './auth.repository';
import { authSchemas } from './auth.schema';

const authController = Container.get(AuthController);
const authRouter = Router();

authRouter.post('/register', validate({ body: authSchemas.register }), async (req, res, next) => {
  try {
    const result = await authController.register(req.body);
    res.status(201).json(result);
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(error);
  }
});

authRouter.post('/login', validate({ body: authSchemas.login }), async (req, res, next) => {
  try {
    const result = await authController.login(req.body);
    res.json(result);
  } catch (error: unknown) {
    if (error instanceof AuthCredentialsError) {
      res.status(401).json({
        success: false,
        errors: {
          type: 'Auth.login',
          message: error.message,
        },
      });
      return;
    }
    next(new ApiError('Auth.login', error instanceof Error ? error.message : String(error)));
  }
});

authRouter.get('/me', authMiddleware, async (_req, res, next) => {
  try {
    const { userId } = res.locals.user as JwtPayload;
    const user = await authController.me(userId);
    res.json({ success: true, data: user });
  } catch (error: unknown) {
    next(new ApiError('Auth.me', error instanceof Error ? error.message : String(error)));
  }
});

export default authRouter;
