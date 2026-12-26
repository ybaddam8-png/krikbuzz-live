import { randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type pg from 'pg';

export type Role = 'fan' | 'admin';
export interface User { id: string; email: string; name: string; role: Role }

// scrypt is built into Node and runs off the main thread, so a login never delays a ball. It shares Node's
// four worker threads with the compression of pages and the lookup of the database's address, so only two
// passwords are worked on at once. A rush of sign-ups waits in line, and everybody else's page still opens.
const PASSWORDS_AT_ONCE = 2;
const hash = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;
let working = 0;
const waiting: (() => void)[] = [];

async function scryptAsync(password: string, salt: Buffer, length: number): Promise<Buffer> {
  if (working < PASSWORDS_AT_ONCE) working++;
  else await new Promise<void>((next) => waiting.push(next)); // whoever finishes hands over the place
  try {
    return await hash(password, salt, length);
  } finally {
    const next = waiting.shift();
    if (next) next();
    else working--;
  }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, 64);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, key] = stored.split(':') as [string, string];
  const actual = await scryptAsync(password, Buffer.from(salt, 'hex'), 64);
  return timingSafeEqual(actual, Buffer.from(key, 'hex'));
}

export const createToken = (user: User, secret: string) =>
  jwt.sign({}, secret, { subject: user.id, expiresIn: '7d', algorithm: 'HS256' });

const PUBLIC_FIELDS = 'id, email, name, role';

/** Returns null when the email is already taken. Everyone who signs up is a fan. */
export async function createFan(pool: pg.Pool, email: string, password: string, name: string): Promise<User | null> {
  const { rows } = await pool.query<User>(
    `INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3)
     ON CONFLICT (email) DO NOTHING RETURNING ${PUBLIC_FIELDS}`,
    [email, name, await hashPassword(password)]);
  return rows[0] ?? null;
}

// Checked when the email is unknown, so both kinds of failed login take the same time.
const dummyHash = hashPassword(randomBytes(16).toString('hex'));

export async function checkLogin(pool: pg.Pool, email: string, password: string): Promise<User | null> {
  const { rows } = await pool.query<User & { password_hash: string }>(
    `SELECT ${PUBLIC_FIELDS}, password_hash FROM users WHERE email = $1`, [email]);
  const row = rows[0];
  const ok = await verifyPassword(password, row?.password_hash ?? (await dummyHash));
  if (!row || !ok) return null;
  const { password_hash: _hash, ...user } = row;
  return user;
}

const LOGIN_WINDOW_MS = 10 * 60_000;
const MAX_FAILED_LOGINS = 10;
const MAX_LOGINS_AT_ONCE = 50;

/**
 * Stops password guessing. Counted per address and email together, so guessing at a public test
 * login does not lock out anyone else. Kept in memory: each server counts for itself.
 */
export function createLoginLimit() {
  const seen = new Map<string, { failed: number; checking: number; until: number }>();
  /** Returns null if this login may not be tried. Otherwise call the result with how it went. */
  return (key: string): ((ok: boolean) => void) | null => {
    const now = Date.now();
    // Oldest first, because every entry lives equally long.
    for (const [old, entry] of seen) {
      if (entry.until > now && seen.size < 10_000) break;
      seen.delete(old);
    }
    const entry = seen.get(key) ?? { failed: 0, checking: 0, until: now + LOGIN_WINDOW_MS };
    if (entry.failed >= MAX_FAILED_LOGINS || entry.failed + entry.checking >= MAX_LOGINS_AT_ONCE) return null;
    seen.set(key, entry);
    entry.checking++;
    return (ok) => {
      entry.checking--;
      if (!ok) entry.failed++;
    };
  };
}

const DEMO_FANS_PER_10_MINUTES = 60;

/**
 * A new fan for one tap of "Try as a demo fan", or null when too many were made lately.
 * The limit is for everyone together. Judges may share an address, and sign-up still works when it is reached.
 */
export async function createDemoFan(pool: pg.Pool): Promise<User | null> {
  const { rows } = await pool.query<User>(
    `INSERT INTO users (email, name, password_hash)
     SELECT $1, $2, $3 WHERE $4 > (
       SELECT count(*) FROM users WHERE email LIKE 'guest-%@demo.krikbuzz.test' AND created_at > now() - interval '10 minutes')
     RETURNING ${PUBLIC_FIELDS}`,
    // Nobody knows the password behind this hash, so the account ends when the fan logs out.
    [`guest-${randomBytes(8).toString('hex')}@demo.krikbuzz.test`, `Guest ${randomInt(1000, 10000)}`, await dummyHash, DEMO_FANS_PER_10_MINUTES]);
  return rows[0] ?? null;
}

/** Create or update a test login from the environment. This is the only way to make an admin. */
export async function seedUser(pool: pg.Pool, email: string, password: string, name: string, role: Role) {
  await pool.query(
    `INSERT INTO users (email, name, password_hash, role) VALUES ($1, $2, $3, $4)
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = EXCLUDED.role`,
    [email.toLowerCase(), name, await hashPassword(password), role]);
}

/** Lets a request through only with a valid token. Pass a role to require it as well. */
export const requireAuth = (pool: pg.Pool, secret: string, role?: Role) =>
  async (req: Request, res: Response, next: NextFunction) => {
    const token = /^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1];
    let userId: string | undefined;
    try {
      userId = token && (jwt.verify(token, secret, { algorithms: ['HS256'] }) as jwt.JwtPayload).sub;
    } catch {
      // An expired or forged token is treated like a missing one.
    }
    // The role comes from the database, not the token, so a role change works at once.
    const user = userId
      ? (await pool.query<User>(`SELECT ${PUBLIC_FIELDS} FROM users WHERE id = $1`, [userId])).rows[0]
      : undefined;
    if (!user) return void res.status(401).json({ error: 'Log in first' });
    if (role && user.role !== role) return void res.status(403).json({ error: `Only an ${role} can do this` });
    res.locals.user = user;
    next();
  };
