import { spawnSync } from 'node:child_process';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { extname, join, relative, resolve } from 'node:path';

const output = resolve('.output');
const bundle = resolve('dist/server');
const mime = new Map(Object.entries({
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
}));

if (!process.env.VITE_SUPABASE_URL || !process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY.startsWith('sb_secret_')) {
  throw new Error('Provide the Supabase URL and publishable key to build Publish Plug.');
}

const build = spawnSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build'], {
  env: {
    ...process.env,
    NITRO_PRESET: 'cloudflare-module',
    VITE_PUBLISHPLUG_PREVIEW: 'false',
    VITE_PUBLISHPLUG_TEST_CHECKOUT: 'false',
  },
  stdio: 'inherit',
});
if (build.error) throw build.error;
if (build.status !== 0) process.exit(build.status ?? 1);

await rm(resolve('dist'), { recursive: true, force: true });
await mkdir(bundle, { recursive: true });
await cp(join(output, 'server'), bundle, { recursive: true });

// The Worker serves its built assets even when the host supplies no asset binding.
const publicRoot = join(output, 'public');
const files = await readdir(publicRoot, { recursive: true, withFileTypes: true });
const assets = Object.fromEntries(await Promise.all(files.filter(file => file.isFile() && file.name !== '_headers').map(async file => {
  const path = join(file.parentPath, file.name);
  const urlPath = '/' + relative(publicRoot, path).split('/').map(encodeURIComponent).join('/');
  return [urlPath, [mime.get(extname(file.name)) ?? 'application/octet-stream', (await readFile(path)).toString('base64')]];
})));
await writeFile(join(bundle, 'site-assets.mjs'), `export default ${JSON.stringify(assets)};\n`);
await cp('scripts/sites-worker.mjs', join(bundle, 'index.js'));

const wranglerPath = join(bundle, 'wrangler.json');
const wrangler = JSON.parse(await readFile(wranglerPath, 'utf8'));
delete wrangler.assets;
wrangler.main = 'index.js';
await writeFile(wranglerPath, JSON.stringify(wrangler, null, 2) + '\n');
