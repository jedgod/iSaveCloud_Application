import path from 'path';
import type {NextConfig} from 'next';
import {PHASE_DEVELOPMENT_SERVER} from 'next/constants';

function createNextConfig(phase: string): NextConfig {
  const isDevServer = phase === PHASE_DEVELOPMENT_SERVER;

  return {
  devIndicators: {
    position: 'bottom-right',
  },
  // The dev server serves its scripts only to localhost unless another hostname is listed. Opening the site from this PC's LAN address
  // (other devices on the network) needs it here, or the page loads without JavaScript and sign-in cannot work. Hostnames only, no port.
  allowedDevOrigins: ['10.0.0.176'],
  distDir: isDevServer
    ? `node_modules/.cache/next-runtime-dev-${process.pid}`
    : 'node_modules/.cache/next-runtime',
  outputFileTracingRoot: path.join(__dirname, '../../'),
  async headers() {
    const scriptSource = isDevServer
      ? "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval';"
      : "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval';";

    return [
      {
        source: '/:path*',
        headers: [
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'X-Frame-Options',
            value: 'DENY',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=()',
          },
          {
            key: 'Content-Security-Policy',
            value:
              `default-src 'self'; base-uri 'self'; frame-ancestors 'none'; object-src 'none'; img-src 'self' data: blob: https:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; ${scriptSource} worker-src 'self' blob:; connect-src 'self' https: wss: http://localhost:4555 http://127.0.0.1:4555;`,
          },
        ],
      },
      {
        source: '/reset-password',
        headers: [
          {key: 'Referrer-Policy', value: 'no-referrer'},
          {key: 'Cache-Control', value: 'no-store'},
        ],
      },
      {
        source: '/api/auth/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value:
              'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
          },
          {
            key: 'Pragma',
            value: 'no-cache',
          },
          {
            key: 'Expires',
            value: '0',
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'X-Frame-Options',
            value: 'DENY',
          },
          {
            key: 'Referrer-Policy',
            value: 'same-origin',
          },
        ],
      },
    ];
  },
  async rewrites() {
    return [];
  },
  // Next.js 16 builds with Turbopack by default and refuses a `webpack` hook without a `turbopack` config. The previous hook
  // only spread an empty alias object (a no-op), so it was removed instead of being ported.
};
}

export default createNextConfig;
