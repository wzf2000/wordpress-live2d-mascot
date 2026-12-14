// Loopback-only whole-page fixture using the shipped loader and CSS bytes.
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'plugin/haru-assets.json')));
// Two tiny, solid-colour lossless WebPs (20x30 and 30x20). Exercise the
// browser's real decode and aspect-ratio checks without shipping artwork.
const idlePoster = 'idle-7d0c19e4884c94e5.webp';
const syntheticPosters = new Map([
  [idlePoster, 'UklGRh4AAABXRUJQVlA4TBEAAAAvE0AHAAdQ4bZ2v/+BiOh/AAA='],
  ['idle-9819726b830c302b.webp', 'UklGRh4AAABXRUJQVlA4TBEAAAAvHcAEAAdQ4bZ2v/+BiOh/AAA='],
]);

async function startFixture(options = {}) {
  const requests = [];
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    requests.push({ path: url.pathname, method: request.method });
    response.setHeader('Cache-Control', 'no-store');
    const send = (type, bytes) => { response.setHeader('Content-Type', type); response.end(bytes); };
    if (options.handle?.(request, response, url, send)) return;
    if (url.pathname === '/') {
      const character = (id) => ({ name: id === 'alpha' ? 'Alpha fixture' : 'Beta fixture',
        root: '/synthetic/resources/' + id + '/', file: 'fixture.model3.json', idle: 'idle',
        greetings: ['wave'], welcome: null, size: 180, offset: 0, credit: 'Synthetic test data' });
      const config = { version: 'synthetic-browser', termsVersion: 'synthetic-v1',
        terms: '/terms', core: '/synthetic/core.js', engine: '/synthetic/engine.js', shaders: '/synthetic/shaders/',
        diagnosticsAllowed: url.searchParams.get('role') === 'administrator',
        snapToEdge: url.searchParams.get('snap') !== '0',
        mobileEnabled: url.searchParams.get('mobile') === '1', mobilePauseOnInput: true, accountEndpoint:'/account',
        characters: { alpha: character('alpha'), beta: character('beta') } };
      const poster = url.searchParams.get('poster');
      if (poster === '1') config.characters.alpha.idlePoster = idlePoster;
      if (poster === 'landscape') config.characters.alpha.idlePoster = 'idle-9819726b830c302b.webp';
      if (poster === 'external') config.characters.alpha.idlePoster = 'https://other.invalid/' + idlePoster;
      if (poster === 'traversal') config.characters.alpha.idlePoster = '../' + idlePoster;
      if (poster === 'externalRoot') {
        config.characters.alpha.idlePoster = idlePoster;
        config.characters.alpha.root = 'https://other.invalid/synthetic/resources/alpha/';
      }
      if (url.searchParams.get('dialogue') === '1') for (const [id, c] of Object.entries(config.characters)) {
        c.greetings = [];
        c.dialogue = Object.fromEntries(['welcome','click','return','morning','afternoon','evening'].map((event) => [event, {enabled:true,cooldown:15,lines:[id + ' <literal> ' + event]}]));
      }
      if (url.searchParams.get('presets') === '1') for (const [id, c] of Object.entries(config.characters)) c.presets = [
        {id:'greet',name:'Quick greeting',motion:'wave',expression:'smile',line:id+' preset line'},
        {id:'text',name:'Text only',motion:'',expression:'',line:id+' text only'},
        {id:'invalid',name:'Invalid preset',motion:'missing',expression:'',line:'Never show'}];
      if (url.searchParams.get('quick') === '1') for (const c of Object.values(config.characters)) c.presets =
        ['one','two','three','four','five'].filter(id=>id!==url.searchParams.get('removePreset')).map((id,index)=>({id,name:['问候','微笑','挥手','想一想','再见'][index],motion:'wave',expression:'',line:id}));
      if (url.searchParams.get('idle') === '1') for (const c of Object.values(config.characters)) { c.dialogue={idle:{enabled:true,cooldown:90,lines:['idle one','idle two','idle three','idle four']}}; }
      if (url.searchParams.get('explicitButtons') === '1') for (const [id, c] of Object.entries(config.characters)) {
        c.dialogue={welcome:{enabled:true,cooldown:20,lines:[id+' welcome']},click:{enabled:true,cooldown:20,lines:[id+' hello one',id+' hello two']},idle:{enabled:true,cooldown:90,lines:['idle one','idle two','idle three'],motions:['wave']}};
        c.welcome='intro';
      }
      if (url.searchParams.get('chatterMotions') === '1') for (const c of Object.values(config.characters)) c.dialogue.idle.motions=['wave'];
      if (url.searchParams.get('noGreeting') === '1') for (const c of Object.values(config.characters)) c.greetings=[];
      if (url.searchParams.get('capture')==='1')config.characters.alpha.captureAllowed=true;
      if (url.searchParams.get('hits') === '1') for (const c of Object.values(config.characters)) c.hitBindings=[{area:'Head',preset:'greet'},{area:'Body',preset:'text'}];
      if (url.searchParams.get('period') === '1') for (const c of Object.values(config.characters)) c.dialogue.welcome.enabled = false;
      if (url.searchParams.has('long')) for (const c of Object.values(config.characters)) c.dialogue.click.lines = [url.searchParams.get('long') === 'zh' ? '欢迎阅读'.repeat(25) : 'W'.repeat(300)];
      if (url.searchParams.get('omitBeta') === '1') delete config.characters.beta;
      if (url.searchParams.get('welcomeOnly') === '1') for (const c of Object.values(config.characters)) { c.welcome = 'intro'; delete c.dialogue; delete c.presets; }
      if (url.searchParams.get('customLabels') === '1') {
        config.characters.alpha.motionLabels = { wave: 'Custom Wave Label' };
        config.characters.alpha.expressionLabels = { smile: 'Custom Smile Label' };
      }
      const external = url.searchParams.get('externalCatalog');
      let inlineConfig = config;
      if (external) {
        const { characters, core, engine, shaders, terms, snapToEdge, mobilePauseOnInput, consentText, i18n, ...bootstrap } = config;
        const catalogPayload = { characters, core, engine, shaders, terms, snapToEdge, mobilePauseOnInput, ...(consentText ? { consentText } : {}), ...(i18n ? { i18n } : {}) };
        if (external === 'escalate') catalogPayload.diagnosticsAllowed = true;
        server.__catalogs = server.__catalogs || new Map();
        const catalogPath = '/uploads/wzf-mascot/catalog-en_US-0123456789ab.json';
        if (external !== 'fail') server.__catalogs.set(catalogPath, JSON.stringify(catalogPayload));
        else server.__catalogs.delete(catalogPath);
        inlineConfig = { ...bootstrap, catalogUrl: external === 'crossOrigin' ? 'https://other.invalid' + catalogPath : catalogPath };
      }
      return send('text/html; charset=utf-8', `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mascot synthetic browser fixture</title><link rel="stylesheet" href="/assets/${manifest.css}"><style>body{font:16px/1.6 system-ui;margin:24px;max-width:68ch}input{font:inherit}dialog{max-width:min(420px,80vw)}.fixture-note{background:#eef4f9;padding:16px}</style></head><body><h1>Browser contract fixture</h1><p class="fixture-note">Synthetic engine and resources. No Cubism SDK, model rendering, real GPU or physical mobile acceptance.</p><label for="outside-input">External reader input</label><input id="outside-input"><button id="outside-button">Reader action</button><dialog id="reader-dialog"><p>Reading notes fixture</p></dialog><script>window.__mascotFixture={events:[],holdCreate:false,holdPlay:false,pendingCreates:[],pendingPlays:[],holdCapture:false,pendingCaptures:[],gpuQueries:0,noFrames:false};</script><script id="wzf-live2d-config" type="application/json">${JSON.stringify(inlineConfig)}</script><script src="/assets/${manifest.loader}" defer></script></body></html>`);
    }
    if (server.__catalogs?.has(url.pathname)) return send('application/json', server.__catalogs.get(url.pathname));
    if (url.pathname === '/assets/' + manifest.loader) return send('text/javascript', fs.readFileSync(path.join(root, 'plugin', manifest.loader)));
    if (url.pathname === '/assets/' + manifest.css) return send('text/css', fs.readFileSync(path.join(root, 'plugin', manifest.css)));
    if (url.pathname === '/synthetic/core.js') return send('text/javascript', '/* Synthetic marker, not Cubism Core. */ window.Live2DCubismCore={syntheticOnly:true};');
    if (url.pathname === '/synthetic/engine.js') return send('text/javascript', fs.readFileSync(path.join(__dirname, 'synthetic-engine.js')));
    if (url.pathname.startsWith('/synthetic/resources/alpha/')) {
      const encoded = syntheticPosters.get(url.pathname.slice('/synthetic/resources/alpha/'.length));
      if (encoded) return send('image/webp', Buffer.from(encoded, 'base64'));
    }
    if (/^\/synthetic\/resources\/(alpha|beta)\/catalog\.json$/.test(url.pathname)) return send('application/json', JSON.stringify({ motions: [{id:'idle',label:'Idle fixture'},{id:'wave',label:'Wave fixture'},{id:'intro',label:'Welcome fixture'}], expressions: [{id:'smile',label:'Smile fixture'}] }));
    if (/^\/synthetic\/resources\/(alpha|beta)\/(fixture\.model3|motion\/(idle|wave|intro)|expression\/smile)\.json$/.test(url.pathname)) return send('application/json', '{"syntheticOnly":true}');
    if (url.pathname === '/terms') return send('text/plain', 'Synthetic fixture terms only. No resource rights are granted.');
    response.statusCode = 404; response.end('Not found');
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { origin: 'http://127.0.0.1:' + server.address().port, requests,
    close: () => new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    }) };
}
module.exports = { startFixture };
