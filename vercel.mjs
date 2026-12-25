// Vercel checks literal rules before the build can resolve the destination.
function apiRewrites() {
  const value = process.env.FOLIO_VERCEL_API_ORIGIN?.trim();
  const api = value && URL.canParse(value) ? new URL(value) : null;
  if (!api || api.protocol !== 'https:' || api.username || api.password ||
      !/^https:\/\/[^/?#@\\\s]+\/?$/i.test(value)) {
    throw new Error('FOLIO_VERCEL_API_ORIGIN must be an HTTPS origin without credentials, path, query or fragment.');
  }
  const source = '/api/v1/:path*';
  return [{ source, destination: api.origin + source }];
}

export const config = {
  "buildCommand": "npm run build",
  "outputDirectory": "dist",
  "cleanUrls": true,
  "rewrites": apiRewrites(),
  "headers": [
    {
      "source": "/(.*)",
      "headers": [
        {
          "key": "X-Content-Type-Options",
          "value": "nosniff"
        },
        {
          "key": "X-Frame-Options",
          "value": "DENY"
        },
        {
          "key": "Referrer-Policy",
          "value": "same-origin"
        },
        {
          "key": "Permissions-Policy",
          "value": "camera=(), microphone=(), geolocation=()"
        },
        {
          "key": "Content-Security-Policy",
          "value": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self'; img-src 'self' data: https:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
        }
      ]
    }
  ]
};
