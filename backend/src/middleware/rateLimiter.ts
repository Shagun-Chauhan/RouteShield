import rateLimit from 'express-rate-limit';
import { config } from '../config/env';

export const reportRateLimiter = rateLimit({
  windowMs: config.rateLimitWindowMs, // 15 minutes default
  max: config.rateLimitMax, // Limit each IP / user
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Too many safety reports submitted from this client. Please try again later.',
  },
  keyGenerator: (req) => {
    // Rate limit per user ID if authenticated, else IP
    return (req as any).user?.userId || req.ip || 'anonymous';
  },
  skip: () => process.env.NODE_ENV === 'test', // Skip during automated test suites
});
