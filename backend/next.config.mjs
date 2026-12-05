import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** @type {import('next').NextConfig} */

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// HSTS et upgrade-insecure-requests seulement quand l'application est servie en HTTPS
// (APP_URL=https://… en production). En local (http://localhost), ils casseraient l'accès.
const httpsEnabled = (process.env.APP_URL || '').startsWith('https://');

// Content-Security-Policy stricte : aucun script/style inline, aucune ressource tierce.
// Le front-end (HTML/CSS/JS vanilla dans ../frontend) n'utilise que des fichiers same-origin.
function buildCsp({ allowFrameAncestors = false, allowObjectSelf = false } = {}) {
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "media-src 'self' blob:",
    allowObjectSelf ? "object-src 'self'" : "object-src 'none'",
    "frame-src 'self'",
    allowFrameAncestors ? "frame-ancestors 'self'" : "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    ...(httpsEnabled ? ['upgrade-insecure-requests'] : []),
  ].join('; ');
}

const csp = buildCsp();

// Équivalent de helmet() pour Next.js : en-têtes appliqués à TOUTES les réponses.
const securityHeaders = [
  { key: 'Content-Security-Policy', value: csp },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=(), payment=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
  { key: 'X-DNS-Prefetch-Control', value: 'off' },
  { key: 'X-Permitted-Cross-Domain-Policies', value: 'none' },
  { key: 'Origin-Agent-Cluster', value: '?1' },
  ...(httpsEnabled ? [{ key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' }] : []),
];

const nextConfig = {
  outputFileTracingRoot: path.resolve(__dirname, '..'),
  poweredByHeader: false,
  reactStrictMode: true,
  serverExternalPackages: ['pdfkit', 'pdf-lib', 'qrcode', 'nodemailer', 'bcryptjs', 'mysql2'],
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      // Les PDF signés (/api/files/*) doivent pouvoir s'afficher dans l'<iframe> same-origin (aperçu évaluateur)
      {
        source: '/api/files/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Content-Security-Policy', value: buildCsp({ allowFrameAncestors: true, allowObjectSelf: true }) },
        ],
      },
      // Les pages HTML et l'API ne doivent pas être mises en cache par des proxys partagés
      // (sauf /api/public/* qui fixe son propre Cache-Control pour absorber les pics d'inscriptions)
      { source: '/api/:path((?!public/).*)', headers: [{ key: 'Cache-Control', value: 'no-store' }] },
    ];
  },
};

export default nextConfig;
