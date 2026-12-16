import * as dns from 'dns';
import mongoose from 'mongoose';
import { config } from './env';

let isConnected = false;

export async function connectDB(uri?: string): Promise<typeof mongoose | null> {
  const connectionUri = uri || config.mongodbUri;

  // Fix Node.js DNS resolution
  dns.setServers(['8.8.8.8', '1.1.1.1']);

  if (isConnected && mongoose.connection.readyState === 1) {
    return mongoose;
  }

  try {
    const conn = await mongoose.connect(connectionUri, {
      serverSelectionTimeoutMS: 10000,
    });

    isConnected = true;

    console.log(
      `[Database] MongoDB connected successfully to: ${conn.connection.host}`
    );

    return conn;
  } catch (err: any) {
    console.error(`[Database] MongoDB connection error: ${err.message}`);
    return null;
  }
}

export async function disconnectDB(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    isConnected = false;
    console.log('[Database] MongoDB disconnected');
  }
}