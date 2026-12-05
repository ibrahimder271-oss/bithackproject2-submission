import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function resolveFrontendDir() {
  const cwd = process.cwd();
  const sibling = path.resolve(cwd, '..', 'frontend');
  if (existsSync(sibling)) return sibling;
  return path.resolve(cwd, 'frontend');
}

function resolveTargetRelativePath(segments) {
  if (segments.length === 0) return 'index.html';
  if (segments.length === 1) {
    if (segments[0] === 'app') return 'app.html';
    if (segments[0] === 'verifier') return 'verify.html';
    if (segments[0] === 'api-docs') return 'api-docs.html';
    if (segments[0] === 'collaborations') return 'collaborations.html';
  }
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || seg.startsWith('.') || seg.includes('/') || seg.includes('\\') || seg.includes('\0')) {
      return null;
    }
  }
  return path.join(...segments);
}

async function serveFrontend(context, headOnly) {
  const { path: segments = [] } = await context.params;
  const relPath = resolveTargetRelativePath(segments);
  if (!relPath) {
    return new Response('Not Found', { status: 404 });
  }

  const frontendDir = resolveFrontendDir();
  const fullPath = path.resolve(frontendDir, relPath);
  if (!fullPath.startsWith(frontendDir + path.sep)) {
    return new Response('Not Found', { status: 404 });
  }

  let info;
  try {
    info = await stat(fullPath);
  } catch {
    return new Response('Not Found', { status: 404 });
  }
  if (!info.isFile()) {
    return new Response('Not Found', { status: 404 });
  }

  const ext = path.extname(fullPath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const cacheControl = ext === '.html' ? 'no-store' : 'public, max-age=300';

  const headers = {
    'Content-Type': contentType,
    'Content-Length': String(info.size),
    'Cache-Control': cacheControl,
  };

  if (headOnly) {
    return new Response(null, { status: 200, headers });
  }

  const content = await readFile(fullPath);
  return new Response(content, { status: 200, headers });
}

export async function GET(_request, context) {
  return serveFrontend(context, false);
}

export async function HEAD(_request, context) {
  return serveFrontend(context, true);
}
