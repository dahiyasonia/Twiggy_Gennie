import express, { type Express } from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { getDb } from './db.js';
import { createApiRouter } from './routes.js';
import { handleMcpHttpRequest } from './mcp.js';
import { startOrderSimulator } from './simulator.js';

export function createApp(): Express {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'twiggy-genie' });
  });

  app.use('/api', createApiRouter());

  // Streamable HTTP MCP endpoint
  app.all('/mcp', (req, res) => {
    void handleMcpHttpRequest(req, res);
  });

  // Serve built React frontend in production if present
  const clientDist = path.join(process.cwd(), 'dist', 'client');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get('/{*splat}', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/mcp')) {
        next();
        return;
      }
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  return app;
}

const isMain =
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  getDb();
  const simInterval = Number(process.env.TWIGGY_SIM_INTERVAL_MS || '5000');
  startOrderSimulator(simInterval);

  const port = Number(process.env.PORT || '3000');
  const app = createApp();
  app.listen(port, () => {
    console.log(`Twiggy Genie server listening on http://localhost:${port}`);
    console.log(`MCP Streamable HTTP endpoint: http://localhost:${port}/mcp`);
    console.log(`Eval token endpoint: http://localhost:${port}/api/eval/token`);
  });
}
