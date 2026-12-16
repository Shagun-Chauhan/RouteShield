import './env';
import cors from 'cors';
import express from 'express';
import { databaseConfigured, initializeDatabase, query } from './db/postgres';
import { authRouter } from './routes/auth';
import { safeHavenRouter } from './routes/safeHavens';

export const app = express();
app.use(cors());
app.use(express.json());

app.get('/api/health', async (_req, res) => {
  let postgres: 'connected' | 'disconnected' | 'not_configured' = 'not_configured';
  if (databaseConfigured) {
    try {
      await query('SELECT 1');
      postgres = 'connected';
    } catch {
      postgres = 'disconnected';
    }
  }

  res.json({
    status: 'ok',
    postgres,
  });
});
app.use('/api', authRouter);
app.use('/api', safeHavenRouter);
app.use('/api', (_req, res) => {
  res.status(503).json({ error: 'Endpoint not yet implemented; demo fallback active' });
});

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

export async function startServer(): Promise<void> {
  if (databaseConfigured) {
    await initializeDatabase().catch((error: unknown) => {
      console.error('PostgreSQL initialization failed:', error);
    });
  } else {
    console.warn('DATABASE_URL is not configured; Safe Havens cache is disabled');
  }

  const port = Number(process.env.PORT || 4000);
  app.listen(port, () => {
    console.log(`RouteShield backend listening on http://localhost:${port}`);
  });
}

if (require.main === module) {
  void startServer();
}
