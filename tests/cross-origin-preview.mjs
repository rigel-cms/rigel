import assert from 'node:assert/strict';
import { createServer as httpServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = fileURLToPath(new URL('../', import.meta.url));
const scratch = path.join(root, '_temp/preview-loading/cross-origin');
await mkdir(scratch, { recursive: true });
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, label) {
  for (let i = 0; i < 200; i++) { const result = await fn(); if (result) return result; await delay(100); }
  throw new Error(`Timed out: ${label}`);
}
const requests = [];
let failure = '';
let writes = 0;
let rejectSave = false;
let savedPost;
const article = JSON.parse(await readFile(path.join(root, 'tests/fixtures/site/src/content/blog/first-post.json'), 'utf8'));
const icons = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="0" height="0"><defs>
<symbol id="astro:phone" viewBox="0 0 24 24"><path d="M2 2h20v20H2z" onclick="parent.previewScriptRan=true"/><script>parent.previewScriptRan=true</script></symbol>
<symbol id="nested" viewBox="0 0 24 24"><use href="#astro:phone"/></symbol>
<symbol id="cycle-a"><use href="#cycle-b"/></symbol><symbol id="cycle-b"><use href="#cycle-a"/></symbol>
<symbol id="duplicate"><path d="M0 0h10v10z"/></symbol><symbol id="duplicate"><circle r="10"/></symbol>
<symbol id="external"><use href="/external.svg#icon"/></symbol>
</defs></svg>
<svg data-icon="local" width="24" height="24"><use href="#astro:phone"/></svg>
<svg data-icon="xlink" width="24" height="24"><use xlink:href="#astro:phone" xmlns:xlink="http://www.w3.org/1999/xlink"/></svg>
<svg data-icon="nested" width="24" height="24"><use href="#nested"/></svg>
<svg data-icon="rejected" width="24" height="24"><use href="/external.svg#icon"/><use href="https://wrong.invalid/external.svg#icon"/><use href="//wrong.invalid/external.svg#icon"/><use href="data:image/svg+xml,%3Csvg%3E#icon"/><use href="javascript:parent.previewScriptRan=true"/><use href="#missing"/><use href="#duplicate"/><use href="#cycle-a"/><use href="#external"/><use href="#bad%20id"/><use href="#not-symbol"/></svg>
<svg><path id="not-symbol" d="M0 0h10v10z"/></svg>`;
const shared = `<section><p data-rigel-doc="amenity:identity" data-rigel-text="en.text">Deployed identity description</p></section><section><h3 data-rigel-doc="amenity:gym" data-rigel-text="en.title">Deployed shared gym</h3><p data-rigel-doc="amenity:gym" data-rigel-text="en.text">Deployed shared description</p></section><section><h3 data-rigel-doc="amenity:complete" data-rigel-text="en.title">Old complete title</h3><p data-rigel-doc="amenity:complete" data-rigel-text="en.text">Stale optional description</p></section>`;
const html = `<!doctype html><html><head><base href="https://wrong.invalid/"><meta http-equiv="refresh" content="0;url=https://wrong.invalid/"><link rel="stylesheet" href="/styles.css"><style>body { min-height: 2000px }</style><script>parent.previewScriptRan = true</script></head><body onload="parent.previewScriptRan=true"><h1 data-rigel-doc="page:about" data-rigel-text="title">Deployed title</h1><h2 data-rigel-text="intro.title">Deployed copy</h2><div data-rigel-richtext="$body"><p>Deployed body</p></div><img src="/pixel.svg" data-rigel-image="image" onerror="parent.previewScriptRan=true"><a href="/escape/">Leave preview</a>${shared}${icons}<form class="layout-form" action="/escape/" onsubmit="parent.previewScriptRan=true"><label>Guests<input name="guests" autofocus></label><button formaction="/escape/">Submit</button></form><iframe src="/escape/"></iframe><object data="/escape/"></object><template data-rigel-item-template=""><p data-rigel-text="items.__item__.title"></p></template></body></html>`;
const formatted = '<time data-rigel-text="date" data-rigel-format="articleDate"></time><time data-rigel-text="intro.date" data-rigel-format="articleDate"></time><span data-rigel-doc="amenity:complete" data-rigel-text="price" data-rigel-format="price"></span>';
function fixture(req, res) {
  requests.push({ url: req.url, headers: req.headers });
  if (req.url === '/styles.css') { res.setHeader('Content-Type', 'text/css'); res.end('h1 { color: rgb(12, 34, 56) } form.layout-form { display: grid; gap: 13px; padding: 17px }'); return; }
  if (req.url === '/pixel.svg') { res.setHeader('Content-Type', 'image/svg+xml'); res.end('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="red"/></svg>'); return; }
  if (failure !== 'cors') res.setHeader('Access-Control-Allow-Origin', '*');
  if (failure === 'redirect') { res.writeHead(302, { Location: '/redirected/' }); res.end(); return; }
  if (req.url.startsWith('/blog/new-remote-article')) { res.writeHead(404, { 'Content-Type': 'text/html' }); res.end('Not built yet'); return; }
  if (failure === '404') { res.writeHead(404, { 'Content-Type': 'text/html' }); res.end('Missing route'); return; }
  res.setHeader('Content-Type', failure === 'type' ? 'text/plain' : 'text/html');
  const prepared = (req.url.startsWith('/preview/blog/') ? html.replace(' data-rigel-doc="page:about"', '') : html).replace('</body>', `${formatted}</body>`);
  res.end(failure === 'anchors' ? '<html><body><h1>Unprepared but visible</h1></body></html>' : sameOrigin ? prepared.replace(/<base[^>]+>|<meta[^>]+>/g, '') : prepared);
}
const remote = httpServer(async (req, res) => {
  if (!requests.length) await delay(800);
  fixture(req, res);
});
await new Promise(resolve => remote.listen(0, '127.0.0.1', resolve));
const draftOrigin = `http://127.0.0.1:${remote.address().port}`;
let sameOrigin = false;
function manifest() {
  const result = {
    pages: [{ slug: 'copy', label: 'Copy fixture', groups: [{ id: 'intro', label: 'Intro', fields: [{ key: 'title', label: 'Copy title', type: 'string' }] }], values: { intro: { title: 'Saved copy' } } }],
    schema: { objects: [], documents: [{ name: 'page', title: 'Pages', type: 'document', folder: 'content/pages', fields: [{ key: 'title', label: 'Title', type: 'string' }] }] },
    documents: [{ id: 'page:about', type: 'page', slug: 'about', data: { title: 'Saved title', image: '/pixel.svg' } }, { id: 'amenity:gym', type: 'amenity', slug: 'gym', loaded: 'metadata', data: { title: 'Metadata-only scalar title' } }, { id: 'amenity:identity', type: 'amenity', slug: 'identity', loaded: 'identity', data: {} }, { id: 'amenity:complete', type: 'amenity', slug: 'complete', loaded: 'complete', data: { en: { title: 'Complete shared title' } } }],
    collections: [{ name: 'blog', label: 'Blog', fields: [{ key: 'title', label: 'Title', type: 'string', required: true }, { key: 'description', label: 'Description', type: 'text' }, { key: 'metaTitle', label: 'Meta title', type: 'string' }, { key: 'ogImage', label: 'Open Graph image', type: 'image' }], posts: [{ slug: 'first-post', ...article }] }],
    preview: { liveUrl: 'https://sunnypixels.io', ...(sameOrigin ? {} : { draftUrl: draftOrigin }), documents: { page: { url: '/page/{slug}/' } }, pages: { copy: '/copy/' }, collections: { blog: { url: '/blog/{slug}/', new: '/preview/blog/' } } },
  };
  result.preview.formats = {
    articleDate: { type: 'date', locale: 'en', options: { year: 'numeric', month: 'long', day: 'numeric' } },
    price: { type: 'number', locale: 'en-US', options: { style: 'currency', currency: 'USD' } },
  };
  result.schema.documents[0].fields.push({ key: 'date', label: 'Date', type: 'date' });
  result.documents[0].data.date = '2026-11-17';
  result.documents[3].data.price = 0;
  result.pages[0].groups[0].fields.push({ key: 'date', label: 'Date', type: 'string' });
  result.pages[0].values.intro.date = '2026-11-17';
  result.collections[0].fields.push({ key: 'date', label: 'Date', type: 'date' });
  result.collections[0].posts[0].frontmatter.date = '2026-11-17';
  return result;
}
await writeFile(path.join(scratch, 'index.html'), '<html><body><div id="app"></div><script type="module" src="/main.js"></script></body></html>');
await writeFile(path.join(scratch, 'main.js'), `import { mount } from 'svelte'; import App from '/src/editor/App.svelte'; import '/src/editor/styles.css'; mount(App, { target: document.getElementById('app') });`);
const dictionaries = { en: {} };
for (const file of await readdir(path.join(root, 'src/editor/i18n/en'))) if (file.endsWith('.json')) Object.assign(dictionaries.en, JSON.parse(await readFile(path.join(root, 'src/editor/i18n/en', file), 'utf8')));
const options = {
  configFile: false, root: scratch, logLevel: 'warn', plugins: [svelte(), {
    name: 'rigel-config-fixture',
    resolveId(id) { if (['virtual:rigel-config', 'virtual:rigel-i18n', 'virtual:rigel-extensions'].includes(id)) return '\0' + id; },
    load(id) {
      if (id === '\0virtual:rigel-config') return 'export default { maxFileSize: 2097152, backend: "local", languages: ["en"] };';
      if (id === '\0virtual:rigel-i18n') return 'export default ' + JSON.stringify(dictionaries);
      if (id === '\0virtual:rigel-extensions') return 'export default [];';
    },
  }],
  resolve: { alias: { '/src': path.join(root, 'src') }, dedupe: ['svelte'] },
  build: { outDir: path.join(scratch, 'dist'), emptyOutDir: true },
  server: { host: '127.0.0.1', port: 0, fs: { allow: [root] }, watch: { ignored: ['**/_temp/**'] } },
};
let vite, chrome, ws;
const exceptions = [];
try {
  await build(options);
  vite = await createServer({ ...options, root: path.join(scratch, 'dist'), plugins: [{ name: 'preview-fixture', configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      if (req.url === '/rigel/manifest.json') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(manifest())); }
      else if (req.url?.startsWith('/rigel/api/local/blog/') && req.method === 'GET') {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(req.url.endsWith('/first-post') ? article : savedPost));
      }
      else if (req.url?.startsWith('/rigel/api/local/')) {
        writes++;
        let raw = ''; for await (const chunk of req) raw += chunk;
        if (req.url.startsWith('/rigel/api/local/blog/')) assert.equal(req.headers['if-none-match'], '*', 'new posts request create-only persistence');
        if (rejectSave) { res.statusCode = 400; res.end('Title: required'); }
        else {
          if (req.url.startsWith('/rigel/api/local/blog/')) { savedPost = JSON.parse(raw); await writeFile(path.join(scratch, 'saved-post.json'), JSON.stringify(savedPost)); }
          res.end('{}');
        }
      }
      else if (/^\/(?:page|copy|blog|preview)\//.test(req.url ?? '')) fixture(req, res);
      else next();
    });
  } }] });
  await vite.listen();
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`;
  const profile = path.join(scratch, `chrome-${Date.now()}`);
  chrome = spawn(process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  const port = await until(async () => { try { return (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; } catch { return false; } }, 'Chrome debugging port');
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise(resolve => ws.addEventListener('open', resolve, { once: true }));
  let id = 0; const pending = new Map();
  const networkRequests = [];
  ws.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.method === 'Network.requestWillBeSent') networkRequests.push(message.params.request.url);
    if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails);
    const entry = pending.get(message.id); if (entry) { pending.delete(message.id); message.error ? entry.reject(message.error) : entry.resolve(message.result); }
  });
  function cdp(method, params = {}) { return new Promise((resolve, reject) => { const key = ++id; pending.set(key, { resolve, reject }); ws.send(JSON.stringify({ id: key, method, params })); }); }
  async function evaluate(expression) {
    const result = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  }
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const button = text => evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(text)}).click()`);
  const input = (selector, text) => evaluate(`{const el = document.querySelector(${JSON.stringify(selector)}); el.value = ${JSON.stringify(text)}; el.dispatchEvent(new Event('input', { bubbles: true }));}`);
  const wait = (expression, label) => until(() => evaluate(expression), label);
  async function open() {
    await cdp('Page.navigate', { url: origin });
    await wait(`!!document.querySelector('#nav-pages')`, 'editor navigation');
  }
  async function page() { await click('#nav-pages'); await evaluate(`[...document.querySelectorAll('main tbody tr')].find(row => [...row.querySelectorAll('td')].some(td => td.textContent.trim() === 'about')).querySelector('button').click()`); }
  const frameDoc = `document.querySelector('iframe')?.contentDocument`;
  await cdp('Runtime.enable'); await cdp('Page.enable'); await cdp('Network.enable');
  await cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
  await open();
  await evaluate(`sessionStorage.setItem('preview-test-token','never-send-this'); document.cookie='preview-test-cookie=never-send-this; path=/'; localStorage.setItem('rigelcms.settings',JSON.stringify({userPref:{editorExperience:'inline'}}))`);
  await open();
  await page();
  await wait(`!!document.querySelector('.preview-loading')`, 'preview-only loading splash');
  assert.equal(await evaluate(`{const overlay=document.querySelector('.preview-loading').getBoundingClientRect(), stage=document.querySelector('.canvas-stage').getBoundingClientRect(), toolbar=document.querySelector('.visual-toolbar').getBoundingClientRect(); overlay.top >= toolbar.bottom && overlay.left >= stage.left && overlay.right <= stage.right && overlay.bottom <= stage.bottom}`), true, 'loading stays inside the iframe viewport');
  await cdp('Page.captureScreenshot').then(r => writeFile(path.join(scratch, 'loading.png'), Buffer.from(r.data, 'base64')));
  await wait(`document.querySelector('.canvas-stage')?.dataset.ready === 'true'`, 'cross-origin prepared visual editor');
  assert.equal(await evaluate(`document.querySelector('.visual-live').href`), `${draftOrigin}/page/about/`);
  assert.equal(await evaluate(`document.querySelector('.visual-live').getAttribute('aria-label')`), 'Preview on website');
  assert.equal(await evaluate(`document.querySelector('.visual-live').getAttribute('data-tooltip')`), 'Preview on website');
  assert.equal(await evaluate(`${frameDoc}.querySelector('h1').textContent`), 'Saved title');
  assert.equal(await evaluate(`${frameDoc}.baseURI`), `${draftOrigin}/page/about/`);
  assert.equal(await evaluate(`${frameDoc}.querySelector('time[data-rigel-text="date"]').textContent`), 'November 17, 2026');
  assert.equal(await evaluate(`${frameDoc}.querySelector('[data-rigel-format="price"]').textContent`), '$0.00');
  await click('[data-schema-path="date"] .date-trigger');
  await wait(`!!document.querySelector('.date-popover:popover-open')`, 'date picker');
  await click('[data-schema-path="date"] [data-date="2026-11-18"]');
  await wait(`${frameDoc}.querySelector('time[data-rigel-text="date"]').textContent === 'November 18, 2026'`, 'unsaved formatted date');
  assert.equal(await evaluate(`${frameDoc}.querySelector('time[data-rigel-text="date"]').getAttribute('datetime')`), '2026-11-18');
  await click('[data-schema-path="date"] .date-trigger');
  await wait(`!!document.querySelector('.date-popover:popover-open')`, 'date picker restore');
  await click('[data-schema-path="date"] [data-date="2026-11-17"]');
  assert.equal(await evaluate(`${frameDoc}.querySelector('template').content.querySelector('p').dataset.rigelText`), 'items.__item__.title');
  await wait(`${frameDoc}.defaultView.getComputedStyle(${frameDoc}.querySelector('h1')).color === 'rgb(12, 34, 56)'`, 'remote CSS');
  await wait(`${frameDoc}.querySelector('img').naturalWidth === 8`, 'remote image');
  assert.equal(await evaluate(`!!window.previewScriptRan`), false);
  assert.equal(await evaluate(`${frameDoc}.querySelectorAll('script,iframe,object,[onload],[onerror],[onclick],[onsubmit],[action],[formaction],[autofocus]').length`), 0);
  assert.deepEqual(await evaluate(`{const doc=${frameDoc}, form=doc.querySelector('form.layout-form'), style=doc.defaultView.getComputedStyle(form); [style.display,style.gap,style.padding,form.querySelectorAll('label > input, button').length]}`), ['grid', '13px', '17px', 2], 'inert form wrappers retain their selectors and layout');
  assert.equal(await evaluate(`${frameDoc}.querySelector('meta[http-equiv="Content-Security-Policy"]').content.includes("form-action 'none'")`), true);
  assert.deepEqual(await evaluate(`[...${frameDoc}.querySelectorAll('h3[data-rigel-doc="amenity:gym"], p[data-rigel-doc="amenity:gym"]')].map(el=>el.textContent)`), ['Deployed shared gym', 'Deployed shared description'], 'metadata-only documents must not blank deployed localized text');
  assert.deepEqual(await evaluate(`[...${frameDoc}.querySelectorAll('h3[data-rigel-doc="amenity:complete"], p[data-rigel-doc="amenity:complete"]')].map(el=>el.textContent)`), ['Complete shared title', ''], 'complete shared data intentionally clears missing optional text');
  assert.equal(await evaluate(`${frameDoc}.querySelector('[data-rigel-doc="amenity:identity"]').textContent`), 'Deployed identity description', 'identity-only documents preserve deployed text');
  for (const icon of ['local', 'xlink', 'nested']) {
    assert.deepEqual(await evaluate(`{const svg=${frameDoc}.querySelector('[data-icon="${icon}"]'), path=svg.querySelector('path'); [svg.querySelector('svg').getAttribute('viewBox'),path?.getAttribute('d'),path?.getBoundingClientRect().width,path?.getBoundingClientRect().height]}`), ['0 0 24 24', 'M2 2h20v20H2z', 20, 20], `${icon} symbol renders inline under the remote base URL`);
  }
  assert.equal(await evaluate(`${frameDoc}.querySelectorAll('use, [data-icon="rejected"] path, [data-icon="rejected"] circle').length`), 0, 'external, invalid, duplicate and cyclic references cannot survive');
  assert(!requests.some(request => request.url.includes('external.svg') || request.url.includes('/escape/')), 'no external SVG or form requests');
  assert.equal(await evaluate(`${frameDoc}.querySelectorAll('base').length`), 1);
  assert.equal(await evaluate(`${frameDoc}.querySelectorAll('meta[http-equiv="refresh"]').length`), 0);
  assert.equal(await evaluate(`document.querySelector('iframe').getAttribute('sandbox')`), 'allow-same-origin');
  await evaluate(`window.originalPreviewDoc=${frameDoc}; ${frameDoc}.defaultView.scrollTo(0,150); window.previewLoadingRestarts=0; window.loadingObserver=new MutationObserver(records=>{for(const record of records) if(record.type==='attributes' && record.target.getAttribute('aria-busy')==='true') previewLoadingRestarts++}); loadingObserver.observe(document.querySelector('.preview-frame'), {attributes:true, attributeFilter:['aria-busy']})`);
  const count = requests.length;
  await evaluate(`{const doc=${frameDoc}, form=doc.querySelector('form'); form.querySelector('button').click(); doc.defaultView.HTMLFormElement.prototype.submit.call(form); form.requestSubmit();}`);
  await delay(250);
  assert.equal(await evaluate(`${frameDoc} === window.originalPreviewDoc`), true, 'form submission cannot navigate the snapshot');
  assert.equal(requests.length, count, 'form submission cannot issue a request');
  assert.deepEqual(networkRequests.filter(url => url.includes('external.svg') || url.includes('/escape/')), [], 'the browser never requests external SVG references or form destinations');
  assert.equal(await evaluate(`!!window.previewScriptRan`), false, 'SVG and form event handlers cannot run');
  await input('[data-schema-path="title"] input', 'Unsaved cross-origin title');
  await wait(`${frameDoc}.querySelector('h1').textContent === 'Unsaved cross-origin title'`, 'unsaved patch');
  assert.equal(await evaluate(`${frameDoc} === window.originalPreviewDoc`), true);
  assert.equal(await evaluate(`${frameDoc}.defaultView.scrollY`), 150);
  await evaluate(`${frameDoc}.querySelector('h1').dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true}))`);
  await wait(`!!document.querySelector('.inline-editor')`, 'inline text edit');
  await input('.inline-editor', 'Inline draft');
  await wait(`${frameDoc}.querySelector('h1').textContent === 'Inline draft'`, 'inline draft patch');
  await evaluate(`document.querySelector('.inline-editor').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))`);
  await evaluate(`${frameDoc}.querySelector('a').click()`);
  await delay(250);
  assert.equal(await evaluate(`${frameDoc} === window.originalPreviewDoc`), true);
  assert.equal(requests.length, count, 'text editing must not refetch HTML/assets or navigate');
  assert.equal(writes, 0, 'no autosave');
  assert.equal(await evaluate(`previewLoadingRestarts`), 0, 'typing and inline editing must not restart the preview loader');
  await cdp('Page.captureScreenshot').then(r => writeFile(path.join(scratch, 'cross-origin.png'), Buffer.from(r.data, 'base64')));
  await click('.brand'); await wait(`!!document.querySelector('.unsaved-dialog[open]')`, 'unsaved guard');
  await button('Keep editing'); await wait(`!document.querySelector('.unsaved-dialog[open]')`, 'keep editing');
  assert.equal(await evaluate(`${frameDoc}.querySelector('h1').textContent`), 'Inline draft');
  await click('.brand'); await button('Discard changes');
  await wait(`!!document.querySelector('.welcome')`, 'discard navigation');
  await page(); await wait(`document.querySelector('.canvas-stage')?.dataset.ready === 'true'`, 'page reopened');
  assert.equal(await evaluate(`${frameDoc}.querySelector('h1').textContent`), 'Saved title');
  await evaluate(`loadingObserver.disconnect(); previewLoadingRestarts=0; window.beforeSaveFrame=document.querySelector('iframe'); loadingObserver.observe(document.querySelector('.preview-frame'), {attributes:true, attributeFilter:['aria-busy']})`);
  await input('[data-schema-path="title"] input', 'Explicit saved title');
  await click('.save-button'); await wait(`!!document.querySelector('.save-status.saved')`, 'explicit Save settled');
  assert.equal(await evaluate(`previewLoadingRestarts === 0 && document.querySelector('iframe') === beforeSaveFrame && !document.querySelector('.preview-loading')`), true, 'editing and Save preserve the revealed iframe without loader restart');
  assert.equal(writes, 1, 'only explicit Save writes');
  assert(requests.every(r => !r.headers.authorization && !r.headers.referer), 'remote receives no token or referrer');
  assert(requests.filter(r => r.url.startsWith('/page/')).every(r => !r.headers.cookie), 'HTML fetch omits cookies');
  await click('.brand'); await click('#nav-pages'); await button('Copy fixture');
  await wait(`${frameDoc}?.querySelector('h2')?.textContent === 'Saved copy'`, 'legacy SitePreview cross-origin');
  assert.equal(await evaluate(`${frameDoc}.querySelector('time[data-rigel-text="intro.date"]').textContent`), 'November 17, 2026');
  assert.equal(await evaluate(`document.querySelector('.visual-live').href`), `${draftOrigin}/copy/`);
  assert.equal(await evaluate(`document.querySelector('.visual-live').getAttribute('aria-label')`), 'Preview on website');
  assert.equal(await evaluate(`document.querySelector('.visual-live').getAttribute('data-tooltip')`), 'Preview on website');
  await wait(`!document.querySelector('.preview-loading')`, 'legacy reveal');
  await evaluate(`loadingObserver.disconnect(); previewLoadingRestarts=0; window.legacyDoc=${frameDoc}; loadingObserver.observe(document.querySelector('.preview-frame'), {attributes:true, attributeFilter:['aria-busy']})`);
  await input('main input[type="text"]:not([readonly])', 'Unsaved copy');
  await wait(`${frameDoc}.querySelector('h2').textContent === 'Unsaved copy'`, 'legacy unsaved patch');
  assert.equal(await evaluate(`previewLoadingRestarts === 0 && ${frameDoc} === legacyDoc && !document.querySelector('.preview-loading')`), true, 'legacy typing preserves the revealed iframe');
  await click('.brand'); await button('Discard changes');
  await click('[data-collection="blog"]'); await button(article.frontmatter.title);
  await wait(`document.querySelector('.canvas-stage')?.dataset.ready === 'true'`, 'article cross-origin');
  assert.equal(await evaluate(`${frameDoc}.querySelector('time[data-rigel-text="date"]').textContent`), 'November 17, 2026');
  assert.equal(await evaluate(`document.querySelector('.visual-live').href`), `${draftOrigin}/blog/first-post/`);
  const articleRequests = requests.length;
  await evaluate(`${frameDoc}.querySelector('[data-rigel-richtext="$body"] p').dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}))`);
  await wait(`${frameDoc}.querySelector('[data-rigel-richtext="$body"]')?.getAttribute('contenteditable') === 'true'`, 'inline article body editor');
  await cdp('Input.insertText', { text: 'Unsaved inline body ' });
  await wait(`${frameDoc}.querySelector('[data-rigel-richtext="$body"]').textContent.includes('Unsaved inline body')`, 'inline body typing');
  assert.equal(await evaluate(`document.querySelector('.save-button').disabled`), false);
  assert.equal(requests.length, articleRequests, 'inline body must not refetch the page');
  assert.equal(writes, 1, 'inline body does not autosave');
  await evaluate(`${frameDoc}.querySelector('.rigel-inline [aria-label="Bold"]').focus({preventScroll:true})`);
  await wait(`!!${frameDoc}.querySelector('[role="tooltip"]:popover-open')`, 'inline formatting tooltip');
  assert.equal(await evaluate(`${frameDoc}.querySelector('[role="tooltip"]').textContent`), 'Bold');
  assert.equal(await evaluate(`${frameDoc}.querySelectorAll('.rigel [title]').length`), 0);
  assert.equal(await evaluate(`${frameDoc}.querySelector('.rigel-inline [aria-label="Bold"]').getAttribute('aria-describedby')`), 'rigel-tooltip');
  await cdp('Page.captureScreenshot').then(r => writeFile(path.join(scratch, 'inline-tooltip.png'), Buffer.from(r.data, 'base64')));
  await evaluate(`new Promise(resolve => ${frameDoc}.defaultView.requestAnimationFrame(() => ${frameDoc}.defaultView.requestAnimationFrame(resolve)))`);
  await evaluate(`{const button=${frameDoc}.querySelector('.rigel-inline [aria-label="Bold"]'); button.blur(); button.focus({preventScroll:true});}`);
  await wait(`!!${frameDoc}.querySelector('[role="tooltip"]:popover-open') && ${frameDoc}.activeElement.getAttribute('aria-label') === 'Bold'`, 'toolbar focus before Escape');
  await evaluate(`${frameDoc}.querySelector('.rigel-inline [aria-label="Bold"]').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))`);
  assert.equal(await evaluate(`!!${frameDoc}.querySelector('[role="tooltip"]:popover-open')`), false);
  assert.equal(await evaluate(`${frameDoc}.activeElement.getAttribute('aria-label')`), 'Bold', 'tooltip Escape keeps toolbar focus');
  await click('.brand'); await button('Discard changes');
  await click('[data-collection="blog"]'); await button('Add new');
  await input('.action-dialog input', 'New remote article'); await button('Create draft');
  await wait(`document.querySelector('.canvas-stage')?.dataset.ready === 'true'`, 'new article template');
  assert.equal(await evaluate(`${frameDoc}.baseURI`), `${draftOrigin}/preview/blog/`);
  assert.equal(await evaluate(`document.querySelector('.visual-live').href`), `${draftOrigin}/blog/new-remote-article/`);
  assert.equal(writes, 1, 'new article preview does not write');
  await evaluate(`window.newArticlePreview = ${frameDoc}`);
  const beforeSaveRequests = requests.length;
  rejectSave = true;
  await click('.save-button');
  await wait(`document.body.textContent.includes('Title: required')`, 'rejected save error');
  assert.equal(await evaluate(`document.querySelector('.save-button').disabled`), false, 'rejected draft stays dirty');
  assert.equal(await evaluate(`document.querySelector('[data-collection-field="title"] input').value`), 'New remote article', 'rejected save retains edits');
  await click('.brand'); await wait(`!!document.querySelector('.unsaved-dialog[open]')`, 'rejected save unsaved guard');
  await button('Keep editing');
  rejectSave = false;
  await click('.save-button'); await wait(`!!document.querySelector('.save-status.saved')`, 'new article explicit save');
  assert.equal(savedPost.frontmatter.description, '', 'untouched description is serialized');
  assert.equal(savedPost.frontmatter.metaTitle, '');
  assert.equal(savedPost.frontmatter.ogImage, '');
  assert.equal(JSON.parse(await readFile(path.join(scratch, 'saved-post.json'), 'utf8')).frontmatter.description, '');
  await wait(`document.querySelector('.canvas-stage')?.dataset.ready === 'true'`, 'saved article keeps its preview');
  assert.equal(await evaluate(`${frameDoc} === window.newArticlePreview`), true, 'Save must not replace the prepared template');
  assert.equal(requests.length, beforeSaveRequests, 'Save must not navigate to the unbuilt article route');
  assert.equal(await evaluate(`${frameDoc}.baseURI`), `${draftOrigin}/preview/blog/`);
  assert.equal(await evaluate(`document.querySelector('.visual-live').href`), `${draftOrigin}/blog/new-remote-article/`);
  await click('.brand');
  await click('[data-collection="blog"]'); await button('New remote article');
  await wait(`document.querySelector('.canvas-stage')?.dataset.ready === 'true'`, 'reopened saved article uses template');
  assert.equal(await evaluate(`${frameDoc}.baseURI`), `${draftOrigin}/preview/blog/`);
  assert.equal(await evaluate(`${frameDoc}.querySelector('h1').textContent`), 'New remote article');
  assert.equal(await evaluate(`document.querySelector('.visual-live').href`), `${draftOrigin}/blog/new-remote-article/`);
  assert(!requests.some(request => request.url.startsWith('/blog/new-remote-article')), 'Unbuilt public routes must not be requested for previews');
  await click('.brand');
  await click('[data-collection="blog"]'); await button('Add new');
  await input('.action-dialog input', 'New remote article'); await button('Create draft');
  await wait(`document.querySelector('.canvas-stage')?.dataset.ready === 'true'`, 'duplicate-title template');
  assert.equal(await evaluate(`document.querySelector('.visual-live').href`), `${draftOrigin}/blog/new-remote-article-2/`);
  await input('[data-collection-field="title"] input', 'Changed title, stable slug');
  assert.equal(await evaluate(`document.querySelector('.visual-live').href`), `${draftOrigin}/blog/new-remote-article-2/`);
  await click('.save-button'); await wait(`!!document.querySelector('.save-status.saved')`, 'duplicate-title explicit save');
  await click('.brand');
  await click('[data-collection="blog"]'); await button('Add new');
  await input('.action-dialog input', 'New remote article'); await button('Create draft');
  await wait(`document.querySelector('.canvas-stage')?.dataset.ready === 'true'`, 'third duplicate-title template');
  assert.equal(await evaluate(`document.querySelector('.visual-live').href`), `${draftOrigin}/blog/new-remote-article-3/`);
  await click('.brand'); await button('Discard changes');
  for (const [mode, message] of [['cors','CORS'], ['404','HTTP 404'], ['type','did not return HTML'], ['redirect','redirects'], ['anchors','isn’t set up for live editing']]) {
    failure = mode; await page();
    await wait(`document.querySelector('.visual-error')?.textContent.includes(${JSON.stringify(message)})`, `${mode} error`);
    if (mode === 'anchors') assert.equal(await evaluate(`${frameDoc}.querySelector('h1').textContent`), 'Unprepared but visible');
    await click('.brand');
  }
  failure = ''; sameOrigin = true;
  await open(); await page();
  await wait(`document.querySelector('.canvas-stage')?.dataset.ready === 'true'`, 'same-origin default');
  assert.equal(await evaluate(`${frameDoc}.querySelector('time[data-rigel-text="date"]').textContent`), 'November 17, 2026');
  assert.equal(await evaluate(`document.querySelector('.visual-live').href`), `${origin}/page/about/`);
  assert.equal(await evaluate(`document.querySelector('iframe').hasAttribute('srcdoc')`), false);
  assert.equal(await evaluate(`${frameDoc}.querySelector('h1').textContent`), 'Saved title');
  await input('[data-schema-path="title"] input', 'Same-origin unsaved');
  await wait(`${frameDoc}.querySelector('h1').textContent === 'Same-origin unsaved'`, 'same-origin patch');
  await click('.brand'); await button('Discard changes');
  await click('[data-collection="blog"]'); await button('Add new');
  await input('.action-dialog input', 'New remote article'); await button('Create draft');
  await wait(`document.querySelector('.canvas-stage')?.dataset.ready === 'true'`, 'same-origin new article template');
  assert.equal(await evaluate(`document.querySelector('.visual-live').href`), `${origin}/blog/new-remote-article/`);
  await evaluate(`window.sameOriginArticlePreview = ${frameDoc}`);
  await click('.save-button'); await wait(`!!document.querySelector('.save-status.saved')`, 'same-origin new article Save');
  await delay(250);
  assert.equal(await evaluate(`document.querySelector('.visual-live').href`), `${origin}/blog/new-remote-article/`);
  assert.equal(await evaluate(`${frameDoc} === window.sameOriginArticlePreview`), true, 'Same-origin Save preserves the template document');
  assert.equal(await evaluate(`new URL(document.querySelector('iframe').src).pathname`), '/preview/blog/');
  await click('.brand'); await click('[data-collection="blog"]'); await button('New remote article');
  await wait(`document.querySelector('.canvas-stage')?.dataset.ready === 'true'`, 'same-origin reopened saved article');
  assert.equal(await evaluate(`document.querySelector('.visual-live').href`), `${origin}/blog/new-remote-article/`);
  assert.equal(await evaluate(`${frameDoc}.querySelector('h1').textContent`), 'New remote article');
  assert.equal(await evaluate(`new URL(document.querySelector('iframe').src).pathname`), '/preview/blog/');
  assert.equal(exceptions.length, 0, JSON.stringify(exceptions));
  await cdp('Page.captureScreenshot').then(r => writeFile(path.join(scratch, 'preview.png'), Buffer.from(r.data, 'base64')));
  console.log('PASS: built editor with actual two-origin HTML, CSS and images; schema/legacy/article/new-entry previews; inline text/body; unsaved patch identity/scroll; new-post untouched SEO serialization; rejected-save draft retention and retry; Save/guards; credential-free HTML fetch; inert form layout/submission blocking; inline local/xlink/nested SVG geometry with viewBox; malicious/external/duplicate/cyclic SVG rejection and no external requests; metadata/identity shared-text preservation and complete optional-field clearing; sandbox/sanitization; CORS/HTTP/type/redirect/anchors errors; same-origin defaults.');
} finally {
  ws?.close(); chrome?.kill(); await vite?.close(); await new Promise(resolve => remote.close(resolve));
}
