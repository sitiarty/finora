// Static build for GitHub Pages without touching the local dev server's .next folder.
// Usage: NEXT_PUBLIC_BASE_PATH=/finora npm run build:pages   (output: ./out)
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

// One id per build: baked into the app and written to out/version.json, so open apps can tell when a newer version is live.
const buildId = (process.env.GITHUB_SHA || 'local').slice(0, 7) + '-' + Date.now().toString(36);
const env = { ...process.env, FINORA_STATIC_EXPORT: '1', NEXT_PUBLIC_BUILD_ID: buildId };
const r = spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['next', 'build'], { stdio: 'inherit', env, shell: process.platform === 'win32' });
if (r.status === 0) writeFileSync('out/version.json', JSON.stringify({ id: buildId, builtAt: new Date().toISOString() }));
process.exit(r.status ?? 1);
