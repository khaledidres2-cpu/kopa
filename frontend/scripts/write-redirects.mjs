// Sends /api/* through Netlify to the API on Render, so the browser sees one site
// and the secure login cookie keeps working. Also lets page refreshes load the app.
import { writeFileSync } from 'node:fs';

const apiUrl = (process.env.API_URL || '').trim().replace(/\/+$/, '');
if (!/^https:\/\/[^/\s]+$/.test(apiUrl)) {
  console.error('API_URL must be set in Netlify to the Render address, e.g. https://kopa-api.onrender.com');
  process.exit(1);
}
writeFileSync('dist/_redirects', `/api/*  ${apiUrl}/api/:splat  200\n/*  /index.html  200\n`);
console.log('Wrote dist/_redirects ->', apiUrl);
