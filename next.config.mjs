/**
 * Local dev / `npm start`: normal Next.js server (unchanged).
 * GitHub Pages: `npm run build:pages` → static export into ./out, served under NEXT_PUBLIC_BASE_PATH (e.g. /finora).
 * Finora has no server code: data lives in the browser (IndexedDB) and the user's own Google Drive.
 */
const isPages = process.env.FINORA_STATIC_EXPORT === '1';
const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';

/** @type {import('next').NextConfig} */
const nextConfig = {
  basePath,
  ...(isPages ? { output: 'export', trailingSlash: true, images: { unoptimized: true } } : {}),
};

export default nextConfig;
