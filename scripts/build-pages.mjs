// Static build for GitHub Pages without touching the local dev server's .next folder.
// Usage: NEXT_PUBLIC_BASE_PATH=/finora npm run build:pages   (output: ./out)
import { spawnSync } from 'node:child_process';

const env = { ...process.env, FINORA_STATIC_EXPORT: '1' };
const r = spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['next', 'build'], { stdio: 'inherit', env, shell: process.platform === 'win32' });
process.exit(r.status ?? 1);
