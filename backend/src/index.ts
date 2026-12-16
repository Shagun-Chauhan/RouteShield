import app from './app';
import { connectDB, disconnectDB } from './config/db';
import { config } from './config/env';

async function bootstrap() {
  console.log('[RouteShield] Starting backend service...');

  // Connect to MongoDB Atlas / URI
  await connectDB();

  const server = app.listen(config.port, () => {
    console.log(`[RouteShield] Server listening on http://localhost:${config.port}`);
    console.log(`[RouteShield] Environment: ${config.nodeEnv}`);
    console.log(`[RouteShield] Community Reports API ready at http://localhost:${config.port}/api/reports`);
  });

  const handleShutdown = async (signal: string) => {
    console.log(`\n[RouteShield] Received ${signal}. Shutting down gracefully...`);
    server.close(async () => {
      await disconnectDB();
      console.log('[RouteShield] Clean shutdown complete.');
      process.exit(0);
    });
  };

  process.on('SIGINT', () => handleShutdown('SIGINT'));
  process.on('SIGTERM', () => handleShutdown('SIGTERM'));
}

if (process.env.NODE_ENV !== 'test') {
  bootstrap().catch((err) => {
    console.error('[RouteShield] Fatal bootstrap error:', err);
    process.exit(1);
  });
}

export default app;
