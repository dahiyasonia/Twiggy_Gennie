import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from '../src/server/index.js';
import { getDb } from '../src/server/db.js';

let appInstance: ReturnType<typeof createApp> | null = null;

export default function handler(req: IncomingMessage, res: ServerResponse) {
  if (!appInstance) {
    getDb();
    appInstance = createApp();
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return appInstance(req as any, res as any);
}

