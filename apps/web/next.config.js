import { createMDX } from 'fumadocs-mdx/next';
import { COVER_IMAGE_HOSTS } from './lib/image-hosts.js';

const withMDX = createMDX();

const SECURITY_HEADERS = [
  { key: 'Content-Security-Policy', value: "frame-ancestors 'self'" },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // The listen page records the microphone or a shared tab; nothing else is used
  {
    key: 'Permissions-Policy',
    value: 'camera=(), geolocation=(), payment=(), usb=(), microphone=(self), display-capture=(self)',
  },
  ...(process.env.NODE_ENV === 'production'
    ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }]
    : []),
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  reactStrictMode: true,
  images: {
    remotePatterns: COVER_IMAGE_HOSTS.map((hostname) => ({ hostname })),
    // Cover art URLs point at fixed files, so optimized copies can stay cached
    minimumCacheTTL: 60 * 60 * 24 * 31,
  },
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
  async headers() {
    return [
      // Every page except the embeddable player and the proxied API (which
      // sets its own): no framing by other sites, so the editor's buttons
      // can't be clickjacked, plus the usual hardening headers
      {
        source: '/:path((?!embed(?:/|$)|api(?:/|$)).*)',
        headers: SECURITY_HEADERS,
      },
      // Track pages stay out of search engines, and so does the API's data (the
      // proxied routes get the header from the API). Not blocked in robots.txt:
      // a crawler has to fetch a URL to see this
      {
        source: '/track/:path*',
        headers: [{ key: 'X-Robots-Tag', value: 'noindex' }],
      },
      {
        source: '/docs-search',
        headers: [
          { key: 'Access-Control-Allow-Origin', value: '*' },
          { key: 'X-Robots-Tag', value: 'noindex' },
        ],
      },
      // The embeddable player may be framed by any site, and by the browser
      // extension's own pages (a bare * doesn't cover extension schemes)
      {
        source: '/embed/:path*',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: 'frame-ancestors * chrome-extension: moz-extension:',
          },
        ],
      },
    ];
  },
  async redirects() {
    return [
      { source: '/extension', destination: '/plugin/browser', permanent: true },
      { source: '/navidrome', destination: '/plugin/navidrome', permanent: true },
    ];
  },
  async rewrites() {
    // Determine backend API URL:
    // 1. Explicit internal service URL (e.g. http://api:4000 in Docker)
    // 2. Explicit public API URL if provided
    // 3. Defaults to http://api:4000 in production container or http://localhost:4000 in dev
    const apiUrl =
      process.env.API_INTERNAL_URL ||
      process.env.NEXT_PUBLIC_API_URL ||
      (process.env.NODE_ENV === 'production' ? 'http://api:4000' : 'http://localhost:4000');

    return [
      {
        source: '/api/:path*',
        destination: `${apiUrl.replace(/\/$/, '')}/api/:path*`,
      },
    ];
  },
};

export default withMDX(nextConfig);
