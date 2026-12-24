// After `next build`: list the exported files so the app opens with no network after one visit.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const files = readdirSync('out', { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
  .map((f) => `${f.parentPath}/${f.name}`.replaceAll('\\', '/').replace(/^out/, ''))
  .filter((f) => /^\/(_next\/static\/.*\.(js|css|woff2)|manifest\.webmanifest|icon[^/]*)$/.test(f)).sort();
const version = createHash('sha1').update(files.map((f) => f + readFileSync(`out${f}`).length).join() + readFileSync('out/index.html') + readFileSync('out/match/demo.html')).digest('hex').slice(0, 10);
writeFileSync('out/sw.js', readFileSync('scripts/sw.js', 'utf8').replace('__VERSION__', version).replace('__FILES__', JSON.stringify(['/', '/match/demo', ...files])));
console.log(`offline app: ${files.length} files, version ${version}`);
