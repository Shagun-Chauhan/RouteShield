import crypto from 'crypto';
import { Router } from 'express';
import { databaseConfigured, query } from '../db/postgres';
import type { QueryResultRow } from 'pg';

export const authRouter = Router();

interface UserRow extends QueryResultRow {
  id: number;
  name: string;
  email: string;
  password_hash: string;
}

const memoryUsers = new Map<string, { id: number; name: string; email: string; passwordHash: string }>();
let nextMemoryId = 1;

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, hashHex] = stored.split(':');
  if (!salt || !hashHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(hashHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

function signToken(payload: { sub: number; email: string; name: string }): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET is not configured');
  }
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(
    JSON.stringify({ ...payload, iat: Math.floor(Date.now() / 1000) }),
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

authRouter.post('/auth/register', async (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!name || !email || password.length < 8) {
    res.status(400).json({ error: 'Name, valid email, and password (8+ chars) are required' });
    return;
  }

  const passwordHash = hashPassword(password);

  if (databaseConfigured) {
    try {
      const existing = await query<UserRow>('SELECT id FROM users WHERE email = $1', [email]);
      if (existing.rows.length > 0) {
        res.status(409).json({ error: 'An account with this email already exists' });
        return;
      }
      const inserted = await query<UserRow>(
        'INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING id, name, email',
        [name, email, passwordHash],
      );
      const user = inserted.rows[0];
      const token = signToken({ sub: user.id, email: user.email, name: user.name });
      res.status(201).json({ token, user: { name: user.name, email: user.email } });
      return;
    } catch (error) {
      console.error('Register failed:', error);
      res.status(500).json({ error: 'Unable to register right now' });
      return;
    }
  }

  if (memoryUsers.has(email)) {
    res.status(409).json({ error: 'An account with this email already exists' });
    return;
  }
  const user = { id: nextMemoryId++, name, email, passwordHash };
  memoryUsers.set(email, user);
  const token = signToken({ sub: user.id, email: user.email, name: user.name });
  res.status(201).json({ token, user: { name: user.name, email: user.email } });
});

authRouter.post('/auth/login', async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!email || !password) {
    res.status(400).json({ error: 'Email and password are required' });
    return;
  }

  if (databaseConfigured) {
    try {
      const result = await query<UserRow>(
        'SELECT id, name, email, password_hash FROM users WHERE email = $1',
        [email],
      );
      const user = result.rows[0];
      if (!user || !verifyPassword(password, user.password_hash)) {
        res.status(401).json({ error: 'Invalid email or password' });
        return;
      }
      const token = signToken({ sub: user.id, email: user.email, name: user.name });
      res.json({ token, user: { name: user.name, email: user.email } });
      return;
    } catch (error) {
      console.error('Login failed:', error);
      res.status(500).json({ error: 'Unable to log in right now' });
      return;
    }
  }

  const user = memoryUsers.get(email);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }
  const token = signToken({ sub: user.id, email: user.email, name: user.name });
  res.json({ token, user: { name: user.name, email: user.email } });
});
