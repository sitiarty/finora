/** URL prefix when hosted under a sub-path (GitHub Pages: /<repo>). Empty for local development. */
export const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH || '';
export const withBase = (path: string) => `${BASE_PATH}${path}`;
