import assert from 'node:assert/strict';
import { createServer as httpServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = fileURLToPath(new URL('../', import.meta.url));
const scratch = path.join(root, '_temp/inline-body-flash');
await mkdir(scratch, { recursive: true });
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, label) {
  for (let i = 0; i < 200; i++) { const result = await fn(); if (result) return result; await delay(20); }
  throw new Error(`Timed out: ${label}`);
}
const requests = [];
function fixture(req, res) {
  const url = new URL(req.url, 'http://localhost');
  requests.push(url.pathname);
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (url.pathname === '/asset.svg') {
    setTimeout(() => { res.setHeader('Content-Type', 'image/svg+xml'); res.end('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"></svg>'); }, 700);
    return;
  }
  if (url.pathname === '/style.css') {
    setTimeout(() => { res.setHeader('Content-Type', 'text/css'); res.end('h1 {color: rgb(12,34,56)}'); }, 600);
    return;
  }
  setTimeout(() => {
    res.setHeader('Content-Type', 'text/html');
    if (url.pathname === '/missing') { res.statusCode = 404; res.end('Missing'); return; }
    res.end(`<!doctype html><html><head>${url.searchParams.has('assets') ? '<link rel="stylesheet" href="/style.css">' : ''}</head><body><h1 ${url.searchParams.has('unprepared') || url.pathname.includes('unprepared') ? '' : 'data-rigel-text="title"'}>Deployed ${url.pathname}</h1>${url.searchParams.has('body') ? '<div data-rigel-richtext="$body"><p>Article body</p></div>' : ''}<button>Hidden control</button>${url.searchParams.has('assets') ? '<img src="/asset.svg">' : ''}</body></html>`);
  }, Number(url.searchParams.get('delay') ?? 0));
}
const remoteRequests = [];
const remote = httpServer((req, res) => { remoteRequests.push(req.url); fixture(req, res); });
await new Promise(resolve => remote.listen(0, '127.0.0.1', resolve));
const remoteOrigin = `http://127.0.0.1:${remote.address().port}`;
await writeFile(path.join(scratch, 'index.html'), '<html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="app"></div><script type="module" src="/main.js"></script></body></html>');
await writeFile(path.join(scratch, 'main.js'), `import { mount } from 'svelte'; import Harness from './Harness.svelte'; import '/src/editor/styles.css'; mount(Harness, {target: document.getElementById('app')});`);
await writeFile(path.join(scratch, 'Harness.svelte'), `<script>
import PreviewFrame from '/src/editor/lib/PreviewFrame.svelte';
import SitePreview from '/src/editor/lib/SitePreview.svelte';
import VisualEditor from '/src/editor/lib/VisualEditor.svelte';
import CollectionPanel from '/src/editor/lib/CollectionPanel.svelte';
import { emptyBody } from '/src/article-body';
let consumer = $state('shared');
let siteTarget = $state({kind:'page', slug:'about'}), siteConfig = $state({}), siteNew = $state(false);
let bodyInline = $state(true), body = $state(emptyBody());
let url = $state('/fast'), reloadToken = $state(0), mounted = $state(true), layout = $state('visual');
let frame = $state(), value = $state('Unsaved title'), error = $state(''), events = $state([]);
window.previewTest = {
  navigate(next) { url = next; }, reload() { reloadToken++; }, unmount() { mounted = false; },
  layout(next) { layout = next; }, edit(next) { value = next; if(frame?.contentDocument?.querySelector('h1')) frame.contentDocument.querySelector('h1').textContent = next; },
  consumer() { consumer = 'legacy'; },
  site(target, config, isNew = false) { siteTarget = target; siteConfig = config; siteNew = isNew; mounted = true; consumer = 'configured'; },
  siteEdit(next) { value = next; }, siteSaved() { siteNew = false; }, reopen() { mounted = true; },
  article(next) { url = next; consumer = 'article'; }, preference(next) { bodyInline = next; },
  events() { return events; }
};
function loaded() { frame.contentDocument.querySelector('h1').textContent = value; events.push({type:'ready', time: performance.now(), url, inert:frame.inert, loader:!!document.querySelector('.preview-loading')}); }
</script>
<div class="rigel" style="display:block;height:700px">
<button onclick={() => layout = layout === 'visual' ? 'legacy' : 'visual'}>Properties</button>
<p role="status">{error}</p>
{#if consumer === 'article'}
<VisualEditor docId="blog:first" values={{title:value}} previewPath={url} {body} {bodyInline} {reloadToken} creating={false} devMode={false} onchange={() => {}} onbody={next => body = next}>
{#snippet properties(selected, focusToken, bodyInline, oneditbody, bodyLoading)}
<CollectionPanel fields={[]} values={{}} storageSlug="first" {body} {selected} {focusToken} {bodyInline} {bodyLoading} {oneditbody} devMode={false} onchange={() => {}} onbody={next => body = next} />
{/snippet}
</VisualEditor>
{:else if consumer === 'configured'}
{#if mounted}<SitePreview target={siteTarget} config={siteConfig} values={{title:value}} body="" isNew={siteNew} />{/if}
{:else}
<div class={layout === 'visual' ? 'canvas-stage' : 'site-preview'} style="height:550px;position:relative;padding:0">
{#if consumer === 'legacy'}
  {#key url}<SitePreview target={{kind:'page', slug:'copy'}} config={{draftUrl:new URL(url,location.href).origin, pages:{copy:new URL(url,location.href).pathname}}} values={{title:value}} body="" />{/key}
{:else if mounted}<PreviewFrame bind:frame {url} {reloadToken} title="Loading regression" onloading={() => { error = ''; events.push({type:'loading', time:performance.now(), url}); }} onload={loaded} onerror={message => {error = message; events.push({type:'error', time:performance.now(), url});}} />{/if}
</div>{/if}</div>`);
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
let checks = 0;
const exceptions = [];
try {
  await build(options);
  vite = await createServer({ ...options, root: path.join(scratch, 'dist'), plugins: [{ name:'fixture', configureServer(server) {
    server.middlewares.use((req, res, next) => /^\/(?:fast|slow|latest|missing|style\.css|asset\.svg|rigel\/preview\/|templates\/)/.test(req.url ?? '') ? fixture(req, res) : next());
  } }] });
  await vite.listen();
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`;
  const profile = path.join(scratch, `chrome-${Date.now()}`);
  chrome = spawn(process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], {stdio:'ignore'});
  const port = await until(async () => { try { return (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; } catch { return false; } }, 'Chrome debugging');
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise(resolve => ws.addEventListener('open', resolve, {once:true}));
  let id = 0; const pending = new Map();
  ws.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails);
    const entry = pending.get(message.id); if (entry) { pending.delete(message.id); message.error ? entry.reject(message.error) : entry.resolve(message.result); }
  });
  function cdp(method, params = {}) { return new Promise((resolve,reject) => { const key = ++id; pending.set(key,{resolve,reject}); ws.send(JSON.stringify({id:key,method,params})); }); }
  async function evaluate(expression) {
    const result = await cdp('Runtime.evaluate', {expression, returnByValue:true, awaitPromise:true});
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  }
  const wait = (expression, label) => until(() => evaluate(expression), label);
  const busy = `document.querySelector('.preview-frame')?.getAttribute('aria-busy') === 'true'`;
  const pendingFrame = `${busy} && !!document.querySelector('iframe[inert][aria-hidden="true"]') && !document.querySelector('.preview-frame iframe:not([inert]), .preview-loading')`;
  const idle = `document.querySelector('iframe')?.classList.contains('revealed') && !document.querySelector('.preview-loading')`;
  const navigate = url => evaluate(`previewTest.navigate(${JSON.stringify(url)})`);
  const screenshot = async name => { const r = await cdp('Page.captureScreenshot'); await writeFile(path.join(scratch,name),Buffer.from(r.data,'base64')); };
  await cdp('Runtime.enable'); await cdp('Page.enable');
  await cdp('Emulation.setDeviceMetricsOverride', {width:1200,height:850,deviceScaleFactor:1,mobile:false});
  await cdp('Page.navigate', {url:origin});
  await wait(idle, 'fast reveal');
  const elapsed = await evaluate(`{const e=previewTest.events(); e.find(x=>x.type==='ready').time-e[0].time}`);
  assert(elapsed < 450, `fast reveal without a minimum hold: ${elapsed}ms`);
  assert.equal(await evaluate(`{const e=previewTest.events().at(-1); e.inert && !e.loader}`), true, 'fast preview binds while inert without a loading splash'); checks++;
  assert.equal(await evaluate(`document.querySelector('iframe').contentDocument.querySelector('h1').textContent`), 'Unsaved title'); checks++;
  await wait(`getComputedStyle(document.querySelector('iframe')).opacity === '1'`, 'first fade complete');
  await navigate('/slow?delay=800&assets');
  await wait(pendingFrame, 'slow same-origin HTML starts inert without a splash');
  await wait(`${busy} && !!document.querySelector('.preview-loading')`, 'slow loader appears');
  assert.equal(await evaluate(`!!document.querySelector('iframe[inert][aria-hidden="true"]')`), true);
  await screenshot('loading.png');
  await evaluate(`document.querySelector('.rigel > button').click()`);
  assert.equal(await evaluate(`!!document.querySelector('.site-preview')`), true); checks++;
  await wait(`!!document.querySelector('iframe').contentDocument?.querySelector('h1')`, 'slow HTML parsed');
  await evaluate(`Object.defineProperty(document.querySelector('iframe').contentDocument.fonts, 'ready', {value: new Promise(() => {})})`);
  await wait(idle, 'slow assets and bounded unresolved fonts finish');
  assert.equal(await evaluate(`document.querySelector('iframe').contentDocument.querySelector('img').naturalWidth`), 8); checks++;
  await navigate(`${remoteOrigin}/fast`);
  await wait(idle, 'cross-origin fast reveal');
  assert.equal(await evaluate(`document.querySelector('iframe').hasAttribute('srcdoc')`), true); checks++;
  await wait(`getComputedStyle(document.querySelector('iframe')).opacity === '1'`, 'cross-origin fade');
  await navigate(`${remoteOrigin}/slow?delay=500&assets`);
  await wait(busy, 'cross-origin slow');
  await delay(600);
  assert.equal(await evaluate(busy), true); checks++;
  await wait(idle, 'cross-origin slow assets');
  await navigate('/fast?fade=1&delay=50'); await wait(idle, 'fade reveal');
  await wait(`Number(getComputedStyle(document.querySelector('iframe')).opacity) > 0 && Number(getComputedStyle(document.querySelector('iframe')).opacity) < 1`, 'intermediate fade');
  const opacity = await evaluate(`Number(getComputedStyle(document.querySelector('iframe')).opacity)`);
  assert(opacity > 0 && opacity < 1, `visible fade intermediate opacity ${opacity}`); checks++;
  await screenshot('fade.png');
  await wait(`getComputedStyle(document.querySelector('iframe')).opacity === '1'`, 'fade end');
  await evaluate(`window.originalFrame=document.querySelector('iframe'); window.originalDoc=originalFrame.contentDocument; window.eventCount=previewTest.events().length; previewTest.edit('Edited while visible')`);
  await delay(600);
  assert.equal(await evaluate(`document.querySelector('iframe') === originalFrame && originalFrame.contentDocument === originalDoc && previewTest.events().length === eventCount && !originalFrame.inert`), true); checks++;
  await evaluate(`previewTest.reload()`); await wait(`${idle} && document.querySelector('iframe') !== originalFrame`, 'reload reveal');
  assert.equal(await evaluate(`document.querySelector('iframe').contentDocument.querySelector('h1').textContent`), 'Edited while visible'); checks++;
  await navigate(`${remoteOrigin}/slow?delay=1000`); await wait(busy, 'stale fetch');
  await navigate('/latest'); await wait(idle, 'latest wins'); await delay(1100);
  assert.equal(await evaluate(`document.querySelector('iframe').contentDocument.URL.endsWith('/latest') && !document.querySelector('.preview-loading')`), true); checks++;
  await evaluate(`document.querySelector('.preview-frame').addEventListener('load', e => Object.defineProperty(e.target.contentDocument.fonts, 'ready', {get() { window.settling = true; return new Promise(() => {}); }}), {capture:true, once:true})`);
  await navigate('/fast?stale-settle=1');
  await wait('window.settling', 'stale frame waiting for fonts');
  await navigate('/latest?next=1&delay=800'); await wait(pendingFrame, 'replacement starts inert');
  await delay(300); assert.equal(await evaluate(`${busy} && document.querySelector('iframe').inert`), true);
  await wait(idle, 'replacement bound');
  assert.equal(await evaluate(`document.querySelector('iframe').contentDocument.URL.endsWith('/latest?next=1&delay=800')`), true); checks++;
  await navigate(`${remoteOrigin}/missing`); await wait(`previewTest.events().at(-1)?.type === 'error'`, 'HTTP failure');
  assert.equal(await evaluate(`!document.querySelector('.preview-loading') && document.querySelector('.preview-frame').getAttribute('aria-busy') === 'false'`), true); checks++;
  await navigate('/slow?delay=20500'); await wait(busy, 'stalled document');
  await delay(20200);
  assert.equal(await evaluate(`!document.querySelector('.preview-loading') && previewTest.events().at(-1).type === 'error' && !document.querySelector('iframe').classList.contains('revealed')`), true); checks++;
  await delay(600);
  assert.equal(await evaluate(`previewTest.events().at(-1).type`), 'error', 'late native load cannot reveal a timed-out frame'); checks++;
  await cdp('Emulation.setEmulatedMedia', {features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await navigate('/fast?reduced=1'); await wait(idle, 'reduced motion');
  const reduced = await evaluate(`{const e=previewTest.events(); e.at(-1).time-e.at(-2).time}`);
  assert(reduced < 450, `fast reduced motion reveal: ${reduced}ms`);
  assert.equal(await evaluate(`previewTest.events().at(-1).loader`), false);
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('iframe')).transitionDuration`), '0s'); checks++;
  await cdp('Emulation.setDeviceMetricsOverride', {width:390,height:800,deviceScaleFactor:1,mobile:true});
  await screenshot('mobile.png');
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true); checks++;
  await navigate('/slow?delay=900'); await wait(pendingFrame, 'reduced motion also delays the loader');
  await wait(`document.querySelector('.preview-spinner') && getComputedStyle(document.querySelector('.preview-spinner')).animationName === 'none'`, 'static reduced-motion loader');
  await evaluate(`window.countBeforeUnmount=previewTest.events().length; previewTest.unmount()`); await delay(1200);
  assert.equal(await evaluate(`previewTest.events().length === countBeforeUnmount && !document.querySelector('.preview-loading')`), true); checks++;
  await evaluate(`previewTest.layout('visual'); previewTest.consumer()`);
  for (const prefix of ['', remoteOrigin]) {
    await navigate(`${prefix}/fast/unprepared`);
    await wait(`document.querySelector('.preview-error')?.textContent.includes('no prepared Rigel anchors')`, 'legacy internal callback error');
    await wait(idle, 'legacy error clears busy and reveals unprepared page');
    assert.equal(await evaluate(`document.querySelector('iframe').inert`), false); checks++;
  }
  const bodyPanel = `document.querySelector('[data-collection-field="$body"]')`;
  const inlinePending = `${bodyPanel}?.querySelector('button')?.disabled === true && !${bodyPanel}?.querySelector('[contenteditable="true"]')`;
  const inlineReady = `${bodyPanel}?.querySelector('button')?.disabled === false && !${bodyPanel}?.querySelector('[contenteditable="true"]')`;
  const panelReady = `!!${bodyPanel}?.querySelector('[contenteditable="true"]')`;
  await cdp('Emulation.setDeviceMetricsOverride', {width:1200,height:850,deviceScaleFactor:1,mobile:false});
  await evaluate(`previewTest.article('/slow?delay=900&body')`);
  await wait(busy, 'article preview pending');
  await evaluate(`{ const button = document.querySelector('.visual-actions button'); if (button.getAttribute('aria-pressed') !== 'true') button.click(); }`);
  await wait(`!!${bodyPanel}`, 'article properties panel');
  assert.equal(await evaluate(inlinePending), true, 'inline preference must not mount the sidebar BlockEditor while preview is pending'); checks++;
  await delay(450);
  assert.equal(await evaluate(inlinePending), true, 'sidebar stays in loading state until the delayed preview is ready'); checks++;
  await screenshot('article-pending.png');
  await wait(idle, 'article preview ready');
  assert.equal(await evaluate(inlineReady), true); checks++;
  const articleAnchor = `document.querySelector('iframe').contentDocument.querySelector('[data-rigel-richtext="$body"]')`;
  assert.equal(await evaluate(`${articleAnchor}.textContent.trim()`), '');
  assert(await evaluate(`${articleAnchor}.getBoundingClientRect().height >= 40`), 'empty article body has a clickable area before editing'); checks++;
  await evaluate(`document.querySelectorAll('.mode-toggle button')[0].click()`);
  await wait(`${articleAnchor}.getBoundingClientRect().height === 0`, 'browse mode preserves empty website layout'); checks++;
  await evaluate(`document.querySelectorAll('.mode-toggle button')[1].click()`);
  await wait(`${articleAnchor}.getBoundingClientRect().height >= 40`, 'edit mode restores empty target');
  const point = await evaluate(`(() => { const f = document.querySelector('iframe').getBoundingClientRect(); const r = ${articleAnchor}.getBoundingClientRect(); return { x: f.left + r.left + r.width / 2, y: f.top + r.top + r.height / 2 }; })()`);
  await cdp('Input.dispatchMouseEvent', {type:'mousePressed', ...point, button:'left', clickCount:1});
  await cdp('Input.dispatchMouseEvent', {type:'mouseReleased', ...point, button:'left', clickCount:1});
  await wait(`${articleAnchor}.isContentEditable`, 'clicking empty body starts inline editing');
  await cdp('Input.insertText', {text:'New article content'});
  await wait(`${articleAnchor}.textContent.includes('New article content')`, 'typing in initially empty article'); checks++;
  await evaluate(`previewTest.reload()`); await wait(busy, 'typed article reload'); await wait(idle, 'typed article ready');
  assert.equal(await evaluate(`${articleAnchor}.textContent`), 'New article content', 'inline edits reach the unsaved draft'); checks++;
  await evaluate(`{ const button = document.querySelector('.visual-actions button'); if (button.getAttribute('aria-pressed') !== 'true') button.click(); }`);
  await wait(inlineReady, 'properties reopened');
  await evaluate(`${bodyPanel}.querySelector('button').click()`);
  await wait(`document.querySelector('iframe')?.contentDocument?.querySelector('[data-rigel-richtext="$body"]')?.getAttribute('contenteditable') === 'true'`, 'sidebar button starts inline body editing'); checks++;
  await evaluate(`previewTest.reload()`); await wait(busy, 'article reload pending');
  assert.equal(await evaluate(inlinePending), true, 'reload clears old inline readiness'); checks++;
  await wait(idle, 'article reload ready');
  assert.equal(await evaluate(inlineReady), true); checks++;
  await navigate('/slow?delay=900&next=1&body'); await wait(busy, 'article navigation pending');
  assert.equal(await evaluate(inlinePending), true, 'navigation clears old inline readiness'); checks++;
  await evaluate(`previewTest.preference(false)`);
  await wait(panelReady, 'panel preference immediately mounts full editor while loading'); checks++;
  await wait(idle, 'panel preview loaded'); assert.equal(await evaluate(panelReady), true); checks++;
  await evaluate(`previewTest.preference(true)`); await wait(inlineReady, 'inline preference restored');
  await navigate('/slow?delay=900'); await wait(busy, 'missing body anchor pending');
  assert.equal(await evaluate(inlinePending), true); await wait(idle, 'missing body anchor loaded');
  await wait(panelReady, 'missing body anchor falls back to panel'); checks++;
  await navigate('/slow/unprepared?delay=900'); await wait(busy, 'unprepared article pending');
  assert.equal(await evaluate(inlinePending), true);
  await wait(`!!document.querySelector('.visual-error')`, 'unprepared article error');
  await wait(panelReady, 'unprepared article panel fallback'); checks++;
  await navigate(`${remoteOrigin}/missing?delay=900`); await wait(busy, 'failed article pending');
  assert.equal(await evaluate(inlinePending), true);
  await wait(`document.querySelector('.visual-error')?.textContent.includes('HTTP 404')`, 'failed article error');
  await wait(panelReady, 'failed preview panel fallback'); checks++;
  await navigate(null); await wait(panelReady, 'no preview URL panel fallback');
  assert.equal(await evaluate(`!!document.querySelector('.preview-frame')`), false); checks++;
  await navigate('/fast?body'); await wait(idle, 'article recovery'); await wait(inlineReady, 'inline recovery');
  await screenshot('article-ready.png');
  await navigate(null); await wait(panelReady, 'no URL clears old ready state'); checks++;
  const explicitConfig = {
    draftUrl: remoteOrigin, liveUrl: 'https://production.example',
    collections: {blog: {url:'/blog/{slug}/', template:'/rigel/preview/blog/'}},
    pages: {about: {url:'/about/', template:'/templates/about/'}},
    documents: {page: {url:'/{slug}/', index:'/', template:'/templates/page/'}},
  };
  const websiteLink = `document.querySelector('a[aria-label="Preview on website"]')?.href`;
  async function site(target, config = explicitConfig, isNew = false) {
    await evaluate(`previewTest.unmount()`);
    await wait(`!document.querySelector('iframe')`, 'reset configured preview');
    await evaluate(`previewTest.site(${JSON.stringify(target)}, ${JSON.stringify(config)}, ${isNew})`);
  }
  async function templateReady(template, publicPath) {
    await wait(`${idle} && document.querySelector('iframe')?.contentDocument?.URL === ${JSON.stringify(origin + template)}`, `editor-origin template ${template}`);
    assert.equal(await evaluate(websiteLink), remoteOrigin + publicPath);
    assert.equal(await evaluate(`document.querySelector('iframe').hasAttribute('srcdoc')`), false);
    assert.equal(await evaluate(`!!document.querySelector('.preview-error')`), false);
    checks++;
  }
  const beforeExplicitRemote = remoteRequests.length;
  await site({kind:'post', collection:'blog', slug:'new-entry', urlSlug:'public-entry'}, explicitConfig, true);
  await templateReady('/rigel/preview/blog/', '/blog/public-entry/');
  assert(requests.includes('/rigel/preview/blog/'), 'the editor must actually request the explicit template'); checks++;
  const beforeEditRequests = requests.length;
  await evaluate(`window.templateFrame=document.querySelector('iframe'); window.templateDoc=templateFrame.contentDocument; previewTest.siteEdit('Unsaved explicit template title')`);
  await wait(`document.querySelector('iframe').contentDocument.querySelector('h1').textContent === 'Unsaved explicit template title'`, 'SitePreview patches unsaved values');
  await delay(600);
  assert.equal(await evaluate(`document.querySelector('iframe') === templateFrame && templateFrame.contentDocument === templateDoc && !templateFrame.inert`), true);
  assert.equal(requests.length, beforeEditRequests, 'editing must not reload the template or save content'); checks++;
  await evaluate(`previewTest.siteSaved()`);
  await templateReady('/rigel/preview/blog/', '/blog/public-entry/');
  assert.equal(await evaluate(`document.querySelector('iframe').contentDocument === templateDoc`), true, 'saving state must not replace the template'); checks++;
  await site({kind:'post', collection:'blog', slug:'saved-entry', urlSlug:'public-entry'});
  await templateReady('/rigel/preview/blog/', '/blog/public-entry/');
  await evaluate(`previewTest.unmount()`); await wait(`!document.querySelector('iframe')`, 'close saved collection preview');
  const beforeReopen = requests.length;
  await evaluate(`previewTest.reopen()`);
  await templateReady('/rigel/preview/blog/', '/blog/public-entry/');
  assert(requests.slice(beforeReopen).includes('/rigel/preview/blog/'), 'reopening a saved collection reloads its template, not its public route'); checks++;
  assert.equal(await evaluate(`document.querySelector('iframe').contentDocument.querySelector('h1').textContent`), 'Unsaved explicit template title'); checks++;
  await screenshot('explicit-template.png');
  await site({kind:'page', slug:'about'});
  await templateReady('/templates/about/', '/about/');
  await site({kind:'document', type:'page', slug:'contact'});
  await templateReady('/templates/page/', '/contact/');
  await site({kind:'document', type:'page', slug:'home'});
  await templateReady('/templates/page/', '/');
  assert.deepEqual(remoteRequests.slice(beforeExplicitRemote), [], 'explicit editor templates never request the remote draft or live host'); checks++;
  for (const template of ['/rigel/', '/rigel/api/content/']) {
    await site({kind:'page', slug:'about'}, {...explicitConfig, pages:{about:{url:'/about/', template}}});
    await wait(`!document.querySelector('iframe') && document.querySelector('.site-preview')?.textContent.includes('No prepared preview URL')`, `forbidden editor template ${template}`);
    assert.equal(await evaluate(websiteLink), remoteOrigin + '/about/'); checks++;
  }
  const legacyConfig = {...explicitConfig, pages:{about:'/about/'}, collections:{blog:{url:'/blog/{slug}/', new:'/templates/legacy-blog/'}}};
  for (const [target, isNew, template, publicPath] of [
    [{kind:'page', slug:'about'}, false, '/about/', '/about/'],
    [{kind:'post', collection:'blog', slug:'legacy-new'}, true, '/templates/legacy-blog/', '/blog/legacy-new/'],
    [{kind:'post', collection:'blog', slug:'legacy-saved'}, false, '/templates/legacy-blog/', '/blog/legacy-saved/'],
  ]) {
    const beforeLegacy = remoteRequests.length;
    await site(target, legacyConfig, isNew);
    await wait(`${idle} && document.querySelector('iframe').hasAttribute('srcdoc') && ${websiteLink} === ${JSON.stringify(remoteOrigin + publicPath)}`, 'legacy remote draft preview');
    assert(remoteRequests.slice(beforeLegacy).includes(template), `legacy preview still fetches draftUrl${template}`);
    checks++;
  }
  assert.equal(exceptions.length,0,JSON.stringify(exceptions));
  await writeFile(path.join(scratch,'results.json'), JSON.stringify({checks,elapsed,reduced,opacity,requests,exceptions},null,2));
  console.log(`PASS ${checks} loading regression groups; fast ${elapsed.toFixed(1)}ms; reduced ${reduced.toFixed(1)}ms; intermediate opacity ${opacity}. Screenshots and results: ${scratch}`);
} finally {
  ws?.close(); chrome?.kill(); await vite?.close(); await new Promise(resolve => remote.close(resolve));
}
