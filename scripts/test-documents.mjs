import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const root = new URL('../', import.meta.url);
const route = '/autoservis/dokumenty';
const files = ['obchodni-podminky-autoservis', 'protokol-prijeti-reklamace']
  .flatMap(name => ['pdf', 'docx'].map(ext => `/dokumenty/${name}.${ext}`));
const hrefs = html => [...html.matchAll(/<a\b[^>]*?\shref\s*=\s*["']([^"']+)["']/gi)].map(match => match[1]);

function checkDownloads(html) {
  const links = hrefs(html);
  for (const file of files) assert.ok(links.includes(file), `Missing link to ${file}`);
}

test('both document pairs are PDF and Word files, not HTML fallbacks', () => {
  for (const file of files) {
    const data = readFileSync(new URL(`public${file}`, root));
    if (file.endsWith('.pdf')) {
      assert.equal(data.subarray(0, 5).toString(), '%PDF-', file);
      assert.ok(data.subarray(-1024).includes('%%EOF'), file);
    } else {
      assert.equal(data.readUInt32LE(0), 0x04034b50, file);
      assert.ok(data.includes('[Content_Types].xml') && data.includes('word/document.xml'), file);
    }
  }
});

test('desktop and mobile menus lead to documents, with direct downloads on the homepage', () => {
  const home = readFileSync(new URL('index.html', root), 'utf8');
  const desktop = home.match(/<header\b[^>]*>[\s\S]*?<\/header>/i)?.[0];
  const mobile = home.match(/<template\b[^>]*\sid=["']navigation["'][^>]*>[\s\S]*?<\/template>/i)?.[0];
  for (const [name, menu] of Object.entries({ desktop, mobile })) {
    assert.ok(menu && hrefs(menu).some(link => link === route || link === '#dokumenty'), name);
  }
  const section = home.match(/<section\b[^>]*\sid=["']dokumenty["'][^>]*>[\s\S]*?<\/section>/i)?.[0];
  assert.ok(section, 'Missing #dokumenty section');
  checkDownloads(section);
  assert.ok(hrefs(section).includes(`${route}#reklamace`));
});

test('the public portal route renders downloads, unique deep links and complaint guidance', async t => {
  const { rewrites } = JSON.parse(readFileSync(new URL('vercel.json', root), 'utf8'));
  assert.equal(rewrites.find(rule => rule.source === route)?.destination, '/portal.html');
  const server = await createServer({
    root: fileURLToPath(root), server: { middlewareMode: true, hmr: false }, appType: 'custom',
  });
  t.after(() => server.close());
  const { default: Portal } = await server.ssrLoadModule('/src/Portal.jsx');
  globalThis.window = { location: new URL(route, 'https://example.test') };
  t.after(() => { delete globalThis.window; });
  const html = renderToStaticMarkup(createElement(Portal));
  checkDownloads(html);
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
  for (const id of ['obchodni-podminky', 'reklamace']) {
    assert.equal(ids.filter(value => value === id).length, 1, id);
  }
  const complaints = html.slice(html.lastIndexOf('<', html.indexOf('id="reklamace"')));
  const headings = [...complaints.matchAll(/<h[2-6]\b[^>]*>(.*?)<\/h[2-6]>/gis)];
  assert.ok(headings.some(([, text]) => /reklam/i.test(text)), 'Missing complaint heading');
  assert.ok(hrefs(complaints).includes('https://coi.gov.cz/informace-o-adr/'));
});
