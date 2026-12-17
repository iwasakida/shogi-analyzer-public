// Dev lab for the home background animals: before/after side by side, same scene, size, seed and time.
//   node scripts/animal-lab.mjs [--base <git ref>] [--port 8766]
// "after" is built from the working tree, "before" from the base ref (default HEAD). Nothing here is part of the app.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
const baseRef = arg('--base', 'HEAD'), port = Number(arg('--port', 8766)), evidence = join(root, 'docs', 'home-animal-evidence');
const out = await mkdtemp(join(tmpdir(), 'animal-lab-'));

async function bundle(dir, globalName) {
  await build({ entryPoints: [join(dir, 'tools/animal-lab/lab-entry.ts')], bundle: true, format: 'iife', globalName: globalName.toUpperCase(), loader: { '.json': 'json' }, outfile: join(out, `${globalName}.js`), logLevel: 'error' });
}
await build({entryPoints:[join(root,'tools/animal-lab/cards-entry.tsx')],bundle:true,format:'iife',jsx:'automatic',outfile:join(out,'cards.js'),logLevel:'error'});
// after: the working tree
await bundle(root, 'after');
// before: the same files at the base ref, patched with the same "manual clock" option so both panes are driven by the lab
const baseDir = join(out, 'base');
await mkdir(baseDir, { recursive: true });
execFileSync('sh', ['-c', `git -C "${root}" archive ${baseRef} src lib | tar -x -C "${baseDir}"`]);
await mkdir(join(baseDir, 'tools/animal-lab'), { recursive: true });
await cp(join(root, 'tools/animal-lab/lab-entry.ts'), join(baseDir, 'tools/animal-lab/lab-entry.ts'));
const patch = async (file, pairs) => { let s = await readFile(file, 'utf8'); for (const [a, b, optional] of pairs) { if (!s.includes(a)) { if (!optional) console.warn('base patch missed:', a.slice(0, 50)); continue; } s = s.replace(a, b); } await writeFile(file, s); };
await patch(join(baseDir, 'src/seaAscii.ts'), [
  ['export function startSeaAscii(canvas: HTMLCanvasElement, scene: SeaScene) {', 'export function startSeaAscii(canvas: HTMLCanvasElement, scene: SeaScene, options: { manual?: boolean } = {}) {'],
  ['const t = reduce.matches ? 0 : time;', 'const t = reduce.matches && !options.manual ? 0 : time;'],
  ['if (disposed || document.hidden || !onScreen) return; if (reduce.matches) draw();', 'if (disposed || document.hidden || !onScreen || options.manual) return; if (reduce.matches) draw();'],
]);
await patch(join(baseDir, 'src/goldfishAscii.ts'), [
  ['export function startGoldfishAscii(canvas: HTMLCanvasElement, options: {seed?: number} = {}) {', 'export function startGoldfishAscii(canvas: HTMLCanvasElement, options: {seed?: number; manual?: boolean} = {}) {'],
  ['const t = motion.matches ? 0 : time;', 'const t = motion.matches && !options.manual ? 0 : time;'],
  ['if (disposed || document.hidden || !onScreen) return; if (motion.matches) draw();', 'if (disposed || document.hidden || !onScreen || options.manual) return; if (motion.matches) draw();', true],
  ['last = 0; if (disposed || document.hidden) return; if (motion.matches) draw();', 'last = 0; if (disposed || document.hidden || options.manual) return; if (motion.matches) draw();', true],
]);
await bundle(baseDir, 'before');

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (req.method === 'POST' && url.pathname === '/api/save-video') {
      const name=(url.searchParams.get('name')||'card.webm').replace(/[^\w.-]/g,'_');
      const parts=[];let size=0;for await(const part of req){size+=part.length;if(size>50_000_000){res.writeHead(413);res.end();return;}parts.push(part);}
      await mkdir(evidence,{recursive:true});await writeFile(join(evidence,name),Buffer.concat(parts));res.writeHead(200);res.end('saved');
    } else if (req.method === 'POST' && url.pathname === '/api/save') {
      const name = (url.searchParams.get('name') || 'frame').replace(/[^\w.-]/g, '_');
      let body = ''; for await (const c of req) body += c;
      await mkdir(evidence, { recursive: true });
      await writeFile(join(evidence, /\.(png|webp)$/.test(name) ? name : `${name}.png`), Buffer.from(body.split(',')[1], 'base64'));
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, name }));
    } else if (req.method === 'POST' && url.pathname === '/api/save-text') {
      const name = (url.searchParams.get('name') || 'notes.txt').replace(/[^\w.-]/g, '_');
      let body = ''; for await (const c of req) body += c;
      await mkdir(evidence, { recursive: true }); await writeFile(join(evidence, name), body);
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, name }));
    } else if (url.pathname === '/cards.html') {
      res.writeHead(200, {'content-type':types['.html']}); res.end(await readFile(join(root,'tools/animal-lab/cards.html')));
    } else if (url.pathname === '/globals.css' || url.pathname === '/night-theme.css') {
      res.writeHead(200, {'content-type':'text/css'}); res.end(await readFile(join(root,'app',url.pathname.slice(1))));
    } else if (url.pathname === '/cards.js') {
      res.writeHead(200, {'content-type':types['.js'],'cache-control':'no-store'}); res.end(await readFile(join(out,'cards.js')));
    } else if (url.pathname === '/' || url.pathname === '/index.html') {
      res.writeHead(200, { 'content-type': types['.html'] }); res.end(await readFile(join(root, 'tools/animal-lab/index.html')));
    } else if (url.pathname === '/before.js' || url.pathname === '/after.js') {
      res.writeHead(200, { 'content-type': types['.js'], 'cache-control': 'no-store' }); res.end(await readFile(join(out, url.pathname.slice(1))));
    } else { res.writeHead(404); res.end('not found'); }
  } catch (error) { res.writeHead(500); res.end(String(error)); }
});
server.listen(port, '127.0.0.1', () => console.log(`animal lab: http://127.0.0.1:${port}/  (before = ${baseRef}, after = working tree)`));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => { server.close(); await rm(out, { recursive: true, force: true }); process.exit(0); });
