import express, { Application, Request, Response } from 'express';
import cors from 'cors';
import authRoutes from './routes/authRoutes';
import reportRoutes from './routes/reportRoutes';
import routeRoutes from './routes/routeRoutes';
import { errorHandler } from './middleware/errorHandler';

const app: Application = express();

// Middlewares
app.use(cors());
app.use(express.json());

// Healthcheck
app.get('/', (_req: Request, res: Response) => {
  res.json({ name: 'RouteShield Backend API', status: 'healthy', version: '0.1.0' });
});
app.get('/api', (_req: Request, res: Response) => {
  res.json({ name: 'RouteShield Backend API', status: 'healthy', version: '0.1.0' });
});

// Mount Routes (supporting both /api/path and /path)
app.use('/api/auth', authRoutes);
app.use('/auth', authRoutes);

app.use('/api/reports', reportRoutes);
app.use('/reports', reportRoutes);

app.use('/api/routes', routeRoutes);
app.use('/routes', routeRoutes);

// Fallback 404 handler
app.use((req: Request, res: Response) => {
  res.status(404).json({ error: `Route not found: ${req.method} ${req.originalUrl}` });
});

// Centralized error handler
app.use(errorHandler);

export default app;
