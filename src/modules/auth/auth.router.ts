import { Router } from 'express';
import { Container } from 'typedi';
import { authMiddleware, JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { createOtpIpLimiter } from '../otp/otp-ip-limiter';
import { AuthController } from './auth.controller';
import { AuthCredentialsError } from './auth.repository';
import { authSchemas } from './auth.schema';
import { AuthService } from './auth.service';

const authController = Container.get(AuthController);
const authService = Container.get(AuthService);
const authRouter = Router();

authRouter.post(
  '/register/request-otp',
  createOtpIpLimiter(),
  validate({ body: authSchemas.registrationOtp }),
  async (req, res, next) => {
    try {
      res.json(await authController.requestRegistrationOtp(req.body));
    } catch (error: unknown) {
      next(error);
    }
  },
);

authRouter.post('/register', validate({ body: authSchemas.register }), async (req, res, next) => {
  try {
    const result = await authService.register(req.body, {
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });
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
    const result = await authService.login(req.body, {
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });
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
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(new ApiError('Auth.login', error instanceof Error ? error.message : String(error)));
  }
});

authRouter.post(
  '/login/request-otp',
  createOtpIpLimiter(),
  validate({ body: authSchemas.loginOtpRequest }),
  async (req, res, next) => {
    try {
      const data = await authService.requestLoginOtp(req.body, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
      res.json({ success: true, data });
    } catch (error: unknown) {
      next(error);
    }
  },
);

authRouter.post(
  '/login/verify-otp',
  validate({ body: authSchemas.loginOtpVerify }),
  async (req, res, next) => {
    try {
      const result = await authService.loginWithOtp(req.body, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
      res.json(result);
    } catch (error: unknown) {
      next(error);
    }
  },
);

authRouter.post(
  '/forgot-password/request-otp',
  createOtpIpLimiter(),
  validate({ body: authSchemas.forgotPasswordOtp }),
  async (req, res, next) => {
    try {
      const data = await authService.requestForgotPasswordOtp(req.body);
      res.json({ success: true, data });
    } catch (error: unknown) {
      next(error);
    }
  },
);

authRouter.post(
  '/forgot-password/reset',
  validate({ body: authSchemas.forgotPasswordReset }),
  async (req, res, next) => {
    try {
      const data = await authService.resetPasswordWithOtp(req.body);
      res.json({ success: true, data });
    } catch (error: unknown) {
      next(error);
    }
  },
);

authRouter.post(
  '/activate-password',
  validate({ body: authSchemas.activatePassword }),
  async (req, res, next) => {
    try {
      const result = await authService.activatePasswordWithToken(req.body, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
      res.json({ success: true, ...result });
    } catch (error: unknown) {
      next(error);
    }
  },
);

// 401 means "log in again"; any other error leaves the session usable, so clients can retry.
authRouter.post('/refresh', validate({ body: authSchemas.refresh }), async (req, res, next) => {
  try {
    const result = await authService.refresh(req.body.refreshToken, {
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });
    res.json(result);
  } catch (error: unknown) {
    next(error);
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

// With a refresh token, logout also works after the access token has expired.
authRouter.post('/logout', async (req, res, next) => {
  const refreshToken: unknown = req.body?.refreshToken;
  if (typeof refreshToken !== 'string' || !refreshToken) {
    next();
    return;
  }
  try {
    const data = await authService.logoutByRefreshToken(refreshToken, {
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });
    res.json({ success: true, data });
  } catch (error: unknown) {
    next(new ApiError('Auth.logout', error instanceof Error ? error.message : String(error)));
  }
});

authRouter.post('/logout', authMiddleware, async (req, res, next) => {
  try {
    const payload = res.locals.user as JwtPayload;
    const data = await authService.logout(payload, {
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });
    res.json({ success: true, data });
  } catch (error: unknown) {
    next(new ApiError('Auth.logout', error instanceof Error ? error.message : String(error)));
  }
});

// With a refresh token, logout-all also works after the access token has expired.
authRouter.post('/logout-all', async (req, res, next) => {
  const refreshToken: unknown = req.body?.refreshToken;
  if (typeof refreshToken !== 'string' || !refreshToken) {
    next();
    return;
  }
  try {
    const data = await authService.logoutAllDevicesByRefreshToken(refreshToken, {
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });
    res.json({ success: true, data });
  } catch (error: unknown) {
    next(new ApiError('Auth.logoutAll', error instanceof Error ? error.message : String(error)));
  }
});

authRouter.post('/logout-all', authMiddleware, async (req, res, next) => {
  try {
    const payload = res.locals.user as JwtPayload;
    const data = await authService.logoutAllDevices(payload, {
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });
    res.json({ success: true, data });
  } catch (error: unknown) {
    next(new ApiError('Auth.logoutAll', error instanceof Error ? error.message : String(error)));
  }
});

authRouter.get('/active-sessions/count', authMiddleware, async (_req, res, next) => {
  try {
    const { userId } = res.locals.user as JwtPayload;
    const data = await authService.getActiveSessionCount(userId);
    res.json({ success: true, data });
  } catch (error: unknown) {
    next(
      new ApiError('Auth.activeSessions', error instanceof Error ? error.message : String(error)),
    );
  }
});

authRouter.post('/heartbeat', authMiddleware, async (_req, res, next) => {
  try {
    const payload = res.locals.user as JwtPayload;
    const data = await authService.heartbeat(payload);
    res.json({ success: true, data });
  } catch (error: unknown) {
    next(new ApiError('Auth.heartbeat', error instanceof Error ? error.message : String(error)));
  }
});

export default authRouter;
