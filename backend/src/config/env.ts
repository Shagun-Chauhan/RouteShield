import dotenv from 'dotenv';
import path from 'path';

// Load .env from backend root or project root
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

export const config = {
  port: parseInt(process.env.PORT || '4000', 10),
  mongodbUri: process.env.MONGODB_URI || 'mongodb://localhost:27017/routeshield',
  jwtSecret: process.env.JWT_SECRET || 'routeshield_super_secret_jwt_key_2026',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  adminKey: process.env.ADMIN_KEY || 'routeshield_admin_secret_2026',
  nodeEnv: process.env.NODE_ENV || 'development',
  rateLimitWindowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS || '900000', 10), // 15 mins
  rateLimitMax: parseInt(process.env.RATE_LIMIT_MAX || '30', 10), // 30 requests per 15 mins for reporting
  reportExpiryDays: parseInt(process.env.REPORT_EXPIRY_DAYS || '14', 10), // 14 days
};
