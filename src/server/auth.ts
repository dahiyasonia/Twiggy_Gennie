import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { getDb, getCityCoords } from './db.js';

export type DietType = 'veg' | 'jain' | 'eggetarian' | 'nonveg';

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: DietType;
  allergens: string[];
  budget: number;
  created_at: string;
}

const TOKEN_SECRET =
  process.env.TWIGGY_TOKEN_SECRET || 'twiggy-genie-secret-key-2026';
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): string {
  const padded = input + '='.repeat((4 - (input.length % 4)) % 4);
  return Buffer.from(
    padded.replace(/-/g, '+').replace(/_/g, '/'),
    'base64'
  ).toString('utf-8');
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hashHex] = stored.split(':');
  if (!salt || !hashHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(hashHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function signToken(userId: string): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: userId,
      iat: Date.now(),
      exp: Date.now() + TOKEN_TTL_MS,
    })
  );
  const signature = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(`${header}.${payload}`)
    .digest();
  return `${header}.${payload}.${base64UrlEncode(signature)}`;
}

export function verifyToken(token: string): { userId: string } | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, payload, sig] = parts;
    const expectedSig = base64UrlEncode(
      crypto
        .createHmac('sha256', TOKEN_SECRET)
        .update(`${header}.${payload}`)
        .digest()
    );
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (
      sigBuf.length !== expBuf.length ||
      !crypto.timingSafeEqual(sigBuf, expBuf)
    ) {
      return null;
    }
    const decoded = JSON.parse(base64UrlDecode(payload)) as {
      sub?: string;
      exp?: number;
    };
    if (!decoded.sub || !decoded.exp || Date.now() > decoded.exp) {
      return null;
    }
    return { userId: decoded.sub };
  } catch {
    return null;
  }
}

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: DietType;
  allergens: string;
  budget: number;
  created_at: string;
}

function rowToUser(row: UserRow): UserProfile {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    city: row.city,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    diet: row.diet,
    allergens: JSON.parse(row.allergens || '[]'),
    budget: row.budget,
    created_at: row.created_at,
  };
}

export function getUserById(userId: string): UserProfile | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(userId) as UserRow | undefined;
  return row ? rowToUser(row) : null;
}

export function normalizeDiet(diet?: string): DietType {
  const d = (diet || 'veg').toLowerCase().trim();
  if (d === 'jain') return 'jain';
  if (d === 'eggetarian' || d === 'egg') return 'eggetarian';
  if (d === 'nonveg' || d === 'non-veg') return 'nonveg';
  return 'veg';
}

export function signupUser(input: {
  email: string;
  password: string;
  name?: string;
  city?: string;
  address?: string;
  diet?: string;
  allergens?: string[];
  budget?: number;
}): { user: UserProfile; token: string } {
  const db = getDb();
  const email = input.email.trim().toLowerCase();
  const existing = db
    .prepare('SELECT id FROM users WHERE email = ?')
    .get(email);
  if (existing) {
    throw new Error('Email already registered');
  }

  const city = (input.city || 'Bengaluru').trim();
  const coords = getCityCoords(city);
  const id = `U-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const diet = normalizeDiet(input.diet);
  const allergens = (input.allergens || []).map((a) => a.toLowerCase().trim());
  const budget = typeof input.budget === 'number' && input.budget > 0 ? input.budget : 500;
  const address = input.address?.trim() || `Central ${city}`;
  const name = input.name?.trim() || email.split('@')[0];

  db.prepare(
    `INSERT INTO users (id, email, password_hash, name, city, address, lat, lng, diet, allergens, budget, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    email,
    hashPassword(input.password),
    name,
    city,
    address,
    coords.lat,
    coords.lng,
    diet,
    JSON.stringify(allergens),
    budget,
    now
  );

  const user = getUserById(id)!;
  return { user, token: signToken(id) };
}

export function loginUser(
  email: string,
  password: string
): { user: UserProfile; token: string } {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM users WHERE email = ?')
    .get(email.trim().toLowerCase()) as UserRow | undefined;
  if (!row || !verifyPassword(password, row.password_hash)) {
    throw new Error('Invalid email or password');
  }
  return { user: rowToUser(row), token: signToken(row.id) };
}

export function createEvalUser(input: {
  diet?: string;
  allergens?: string[];
  city?: string;
  budget?: number;
  address?: string;
}): { user: UserProfile; token: string } {
  const db = getDb();
  const id = `eval-${crypto.randomUUID().slice(0, 12)}`;
  const email = `${id}@eval.twiggy.local`;
  const city = (input.city || 'Bengaluru').trim();
  const coords = getCityCoords(city);
  const diet = normalizeDiet(input.diet);
  const allergens = (input.allergens || []).map((a) => a.toLowerCase().trim());
  const budget = typeof input.budget === 'number' && input.budget > 0 ? input.budget : 500;
  const address = input.address?.trim() || `Central ${city}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO users (id, email, password_hash, name, city, address, lat, lng, diet, allergens, budget, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    email,
    hashPassword(crypto.randomBytes(12).toString('hex')),
    `Eval User (${city})`,
    city,
    address,
    coords.lat,
    coords.lng,
    diet,
    JSON.stringify(allergens),
    budget,
    now
  );

  const user = getUserById(id)!;
  return { user, token: signToken(id) };
}

export function updateUserProfile(
  userId: string,
  updates: Partial<{
    name: string;
    city: string;
    address: string;
    diet: string;
    allergens: string[];
    budget: number;
  }>
): UserProfile {
  const db = getDb();
  const current = getUserById(userId);
  if (!current) throw new Error('User not found');

  const city = updates.city?.trim() || current.city;
  const coords = updates.city ? getCityCoords(city) : { lat: current.lat, lng: current.lng };
  const diet = updates.diet ? normalizeDiet(updates.diet) : current.diet;
  const allergens = updates.allergens
    ? updates.allergens.map((a) => a.toLowerCase().trim())
    : current.allergens;
  const budget =
    typeof updates.budget === 'number' && updates.budget > 0
      ? updates.budget
      : current.budget;

  db.prepare(
    `UPDATE users SET name = ?, city = ?, address = ?, lat = ?, lng = ?, diet = ?, allergens = ?, budget = ?
     WHERE id = ?`
  ).run(
    updates.name?.trim() || current.name,
    city,
    updates.address?.trim() || current.address,
    coords.lat,
    coords.lng,
    diet,
    JSON.stringify(allergens),
    budget,
    userId
  );

  return getUserById(userId)!;
}

export interface AuthenticatedRequest extends Request {
  user?: UserProfile;
}

export function authenticateBearer(authHeader?: string): UserProfile | null {
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const verified = verifyToken(match[1].trim());
  if (!verified) return null;
  return getUserById(verified.userId);
}

export function authMiddleware(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  const user = authenticateBearer(req.headers.authorization);
  if (!user) {
    res.status(401).json({ error: 'Unauthorized: valid Bearer token required' });
    return;
  }
  req.user = user;
  next();
}
