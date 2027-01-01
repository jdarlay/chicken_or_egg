import test from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile, readdir } from 'node:fs/promises';

const publicDirectory = new URL('../public/', import.meta.url);
const [html, javascript, manifestText, workflow] = await Promise.all([
  readFile(new URL('index.html', publicDirectory), 'utf8'),
  readFile(new URL('app.js', publicDirectory), 'utf8'),
  readFile(new URL('manifest.webmanifest', publicDirectory), 'utf8'),
  readFile(new URL('../.github/workflows/pages.yml', import.meta.url), 'utf8'),
]);

test('utilise des chemins relatifs compatibles avec un sous-dossier GitHub Pages', () => {
  assert.doesNotMatch(html, /(?:src|href)="\//);
  const manifest = JSON.parse(manifestText);
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.icons[0].src, './icon.svg');
});

test('ne contient ni appel API ni service worker hors ligne', () => {
  assert.doesNotMatch(javascript, /\bfetch\s*\(/);
  assert.doesNotMatch(javascript, /serviceWorker|service-worker/);
  assert.doesNotMatch(html, /serviceWorker|service-worker/);
});

test('tous les modules importés sont présents dans le dossier publié', async () => {
  const files = (await readdir(publicDirectory)).filter((file) => file.endsWith('.js'));
  assert.ok(files.includes('local-store.js'));
  assert.ok(files.includes('local-model.js'));
  assert.ok(files.includes('validation.js'));

  for (const file of files) {
    const fileUrl = new URL(file, publicDirectory);
    const source = await readFile(fileUrl, 'utf8');
    for (const match of source.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
      const specifier = match[1];
      assert.ok(specifier.startsWith('./'), `${file} importe un chemin non relatif : ${specifier}`);
      await access(new URL(specifier, fileUrl));
    }
  }
});

test('le workflow publie uniquement le dossier public avec les actions Pages', async () => {
  assert.match(workflow, /branches:\s*\[main\]/);
  assert.match(workflow, /path:\s*public/);
  assert.match(workflow, /actions\/deploy-pages@v4/);
  await assert.rejects(access(new URL('data/entries.json', publicDirectory)));
});
