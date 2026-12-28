import type { NextConfig } from 'next';
import { fileURLToPath } from 'node:url';

const isDev = process.env.NODE_ENV !== 'production';
// Read at build time: rewrites are compiled into the build output.
const apiUrl = process.env.API_URL ?? 'http://localhost:4000';

const realtimeUrl = process.env.NEXT_PUBLIC_REALTIME_URL ?? 'http://localhost:4000';

const csp = [
  "default-src 'self'",
  // Next.js emits inline bootstrap scripts. Nonces would force every page to render dynamically.
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  // Live updates connect to the API directly. See docs/architecture.md.
  `connect-src 'self' ${realtimeUrl.replace(/^http/, 'ws')}${isDev ? ' ws:' : ''}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const config: NextConfig = {
  poweredByHeader: false,
  // The end-to-end tests build into their own directory, because API_URL is part of the build.
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  turbopack: { root: fileURLToPath(new URL('../..', import.meta.url)) },
  // The browser only talks to this origin, so session cookies stay first-party and CORS stays off.
  rewrites: async () => [{ source: '/api/v1/:path*', destination: `${apiUrl}/api/v1/:path*` }],
  headers: async () => [
    {
      source: '/:path*',
      headers: [
        { key: 'Content-Security-Policy', value: csp },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ...(isDev
          ? []
          : [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }]),
      ],
    },
  ],
};

export default config;
