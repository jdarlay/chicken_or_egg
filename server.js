import http from 'node:http';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EntryStore } from './lib/store.js';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const DEFAULT_DATA_FILE = path.join(ROOT_DIR, 'data', 'entries.json');
const MAX_BODY_SIZE = 16 * 1024;

const STATIC_FILES = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/stats.js', ['stats.js', 'text/javascript; charset=utf-8']],
  ['/csv.js', ['csv.js', 'text/javascript; charset=utf-8']],
  ['/validation.js', ['validation.js', 'text/javascript; charset=utf-8']],
  ['/local-model.js', ['local-model.js', 'text/javascript; charset=utf-8']],
  ['/local-store.js', ['local-store.js', 'text/javascript; charset=utf-8']],
  ['/manifest.webmanifest', ['manifest.webmanifest', 'application/manifest+json; charset=utf-8']],
  ['/icon.svg', ['icon.svg', 'image/svg+xml']],
]);

function httpError(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}

function setCommonHeaders(response) {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('X-Frame-Options', 'DENY');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  );
}

function sendJson(response, statusCode, data) {
  const body = JSON.stringify(data);
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  response.end(body);
}

async function readJson(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_SIZE) {
      throw httpError(413, 'La requête est trop volumineuse.');
    }
    chunks.push(chunk);
  }

  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('Object expected');
    }
    return data;
  } catch {
    throw httpError(400, 'Le corps de la requête doit être un objet JSON valide.');
  }
}

function decodePathPart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw httpError(400, 'Un paramètre dans l’URL est invalide.');
  }
}

async function serveStatic(request, response, pathname) {
  const staticFile = STATIC_FILES.get(pathname);
  if (!staticFile) {
    return false;
  }

  const [fileName, contentType] = staticFile;
  const content = await readFile(path.join(PUBLIC_DIR, fileName));
  response.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': content.length,
    'Cache-Control': 'no-cache',
  });
  response.end(request.method === 'HEAD' ? undefined : content);
  return true;
}

export async function createApp({ dataFile = DEFAULT_DATA_FILE } = {}) {
  const store = new EntryStore(dataFile);
  await store.init();

  const server = http.createServer(async (request, response) => {
    setCommonHeaders(response);

    try {
      const { pathname } = new URL(request.url || '/', 'http://localhost');

      if (pathname === '/api/health' && request.method === 'GET') {
        sendJson(response, 200, { status: 'ok' });
        return;
      }

      if (pathname === '/api/state' && request.method === 'GET') {
        sendJson(response, 200, store.getState());
        return;
      }

      if (pathname === '/api/entries' && request.method === 'GET') {
        sendJson(response, 200, { entries: store.list() });
        return;
      }

      if (pathname === '/api/hens') {
        if (request.method === 'GET') {
          sendJson(response, 200, { hens: store.listHens() });
          return;
        }
        if (request.method === 'POST') {
          const body = await readJson(request);
          const result = await store.addHen(body.name);
          sendJson(response, 201, result);
          return;
        }
        response.setHeader('Allow', 'GET, POST');
        throw httpError(405, 'Méthode non autorisée.');
      }

      const henMatch = pathname.match(/^\/api\/hens\/([^/]+)$/);
      if (henMatch) {
        const id = decodePathPart(henMatch[1]);
        if (request.method === 'PATCH') {
          const body = await readJson(request);
          const changes = {};
          if (Object.hasOwn(body, 'name')) {
            changes.name = body.name;
          }
          if (Object.hasOwn(body, 'archived')) {
            changes.archived = body.archived;
          }
          const result = await store.updateHen(id, changes);
          sendJson(response, 200, result);
          return;
        }
        response.setHeader('Allow', 'PATCH');
        throw httpError(405, 'Méthode non autorisée.');
      }

      const entryMatch = pathname.match(/^\/api\/entries\/([^/]+)$/);
      if (entryMatch) {
        const date = decodePathPart(entryMatch[1]);

        if (request.method === 'PUT') {
          const body = await readJson(request);
          const result = await store.upsertEntry(date, body.counts, body.unassigned ?? 0);
          sendJson(response, result.created ? 201 : 200, result);
          return;
        }

        if (request.method === 'DELETE') {
          const result = await store.deleteEntry(date);
          if (!result.deleted) {
            throw httpError(404, 'Ce relevé n’existe pas.');
          }
          response.writeHead(204, { 'Cache-Control': 'no-store' });
          response.end();
          return;
        }

        response.setHeader('Allow', 'PUT, DELETE');
        throw httpError(405, 'Méthode non autorisée.');
      }

      if (pathname.startsWith('/api/')) {
        throw httpError(404, 'Route API introuvable.');
      }

      if (request.method === 'GET' || request.method === 'HEAD') {
        if (await serveStatic(request, response, pathname)) {
          return;
        }
      }

      throw httpError(404, 'Page introuvable.');
    } catch (error) {
      const statusCode = error.statusCode || 500;
      if (statusCode >= 500) {
        console.error(error);
      }
      if (!response.headersSent) {
        sendJson(response, statusCode, {
          error: statusCode >= 500 ? 'Erreur interne du serveur.' : error.message,
        });
      } else {
        response.end();
      }
    }
  });

  return { server, store };
}

const isMain = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '0.0.0.0';
  const dataFile = process.env.DATA_FILE || DEFAULT_DATA_FILE;

  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('PORT doit être un numéro de port valide.');
  }

  const { server } = await createApp({ dataFile });
  server.listen(port, host, () => {
    const actualPort = server.address().port;
    console.log(`Mes œufs — serveur démarré sur le port ${actualPort}`);
    console.log(`Local : http://localhost:${actualPort}`);
    for (const addresses of Object.values(os.networkInterfaces())) {
      for (const address of addresses || []) {
        if (address.family === 'IPv4' && !address.internal) {
          console.log(`Réseau : http://${address.address}:${actualPort}`);
        }
      }
    }
    console.log(`Données : ${dataFile}`);
  });

  const shutdown = () => server.close(() => process.exit(0));
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
