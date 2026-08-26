import type { NextConfig } from 'next';

// Ported from public/_headers. Two deliberate changes from the Cloudflare version:
//   * connect-src no longer lists the Zoho hosts — on Vercel every Zoho call is made
//     server-side from a route handler, so the browser only ever talks to 'self'.
//   * the pages.dev CORS allowance is gone; all API calls are same-origin.
// `next dev` compiles every chunk with eval-source-map, so the browser executes the
// whole client bundle through eval(). Without 'unsafe-eval' the scripts are fetched
// (200) and then refused, React never hydrates, and the app sits on the server-rendered
// "Initializing…" screen forever with nothing in the network tab to explain it.
// Production never uses eval, so the deployed policy stays strict — the relaxation is
// scoped to the dev server only.
const DEV = process.env.NODE_ENV !== 'production';

const CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${DEV ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

const nextConfig: NextConfig = {
  // Next 16 writes AGENTS.md and CLAUDE.md into the repo root on every dev start, as
  // untracked files describing the framework's own conventions. This repo documents itself
  // in docs/ and its comments, and a tool-generated file appearing in `git status` after
  // every `npm run dev` is noise that someone eventually commits by accident. Off.
  agentRules: false,

  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: CSP },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains; preload' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
};

export default nextConfig;
