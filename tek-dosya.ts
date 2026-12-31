// Derlenmiş sayfayı her şeyi içinde tek bir HTML dosyası yapar. Diskten çift tıklayarak, internetsiz açılır.
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'fflate';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const sample = gzipSync(readFileSync(new URL('public/altay-kule.stl', import.meta.url)), { level: 9, mtime: 0 });
const embedded = `<script type="text/plain" id="sample-data">${Buffer.from(sample).toString('base64')}</script>`;

let page = read('dist-web/index.html');

function swap(pattern: RegExp, make: (path: string) => string): void {
  const found = pattern.exec(page);
  if (!found) throw new Error(`dist-web/index.html içinde yok: ${pattern}`);
  page = page.replace(found[0], () => make(found[1]));
}

// Dosya zaten kendisi, başka yere geçmesin.
swap(/ *<script>\s*\/\/[^\n]*\n\s*if \(location\.protocol[^\n]*\n\s*<\/script>\n/, () => '');
swap(/<link rel="stylesheet"[^>]*href="\/baski-kontrol\/([^"]+)">/, (path) => `<style>${read(`dist-web/${path}`)}</style>`);
swap(/<script type="module"[^>]*src="\/baski-kontrol\/([^"]+)"><\/script>/, (path) => {
  const code = read(`dist-web/${path}`).replaceAll('</script', '<\\/script').replaceAll('<!--', '<\\!--');
  return `${embedded}\n    <script type="module">${code}</script>`;
});

for (const path of ['baski-kontrol.html', 'dist-web/baski-kontrol.html']) writeFileSync(new URL(path, import.meta.url), page);
