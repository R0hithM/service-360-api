import path from 'path';
import cors from 'cors';
import express, { Application, Request, Response } from 'express';
import { corsConfig } from './middlewares/cors';
import ErrorsMiddlewar from './middlewares/error';

import { setupSwagger } from './middlewares/swagger';
import { authMiddleware } from './middlewares/auth';
import authRouter from './modules/auth/auth.router';
import publicDocumentsRouter from './modules/document-share/public-documents.router';
import publicEnquiriesRouter from './modules/public-enquiries/public-enquiries.router';
import superAdminRouter from './modules/superadmin/superadmin.router';
import mainRouter from './modules/routes';

const app: Application = express();

// --- Global middleware -----------------------------------------------------
app.use(cors(corsConfig));
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));

// --- Serve public uploads statically ---------------------------------------
app.use('/uploads', express.static(path.resolve(process.cwd(), 'public', 'uploads')));

// --- Swagger UI (serves generated/swagger.json) ----------------------------
setupSwagger(app);

// --- Health check ----------------------------------------------------------
app.get('/health', (_req: Request, res: Response) => {
  res.status(200).json({ uptime: process.uptime(), timestamp: new Date().toISOString() });
});

// --- API routes ------------------------------------------------------------
app.use('/api', (_req: Request, res: Response, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  next();
});
app.use('/api/auth', authRouter);
app.use('/api/superadmin', superAdminRouter);
app.use('/api/public', publicDocumentsRouter);
app.use('/api/public', publicEnquiriesRouter);
app.use('/api', authMiddleware, mainRouter);

//Call Error Middleware
ErrorsMiddlewar.setup(app);

export default app;
