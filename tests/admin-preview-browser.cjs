// Actual admin and isolated preview controllers, synthetic engine/resources only.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {startFixture}=require('./browser/fixture.cjs');
const {chromium}=require(process.env.MASCOT_PLAYWRIGHT||'playwright');
const root=path.resolve(__dirname,'..'),out=process.argv[2];if(out)fs.mkdirSync(out,{recursive:true});
const events=['welcome','click','morning','afternoon','evening','return','idle'];
const fields=events.map(event=>`<fieldset><legend>${event}</legend><input type="checkbox" name="dialogue[${event}][enabled]" checked><input type="number" name="dialogue[${event}][cooldown]" value="${event==='idle'?120:30}"><textarea name="dialogue[${event}][lines]">${event} original</textarea>${event==='idle'?'<select multiple name="dialogue[idle][motions][]"><option value="wave">Wave</option><option value="intro" selected>Intro</option></select>':''}</fieldset>`).join('');
const presetFields=Array.from({length:8},(_,i)=>`<input type="hidden" name="presets[${i}][id]" value="preset-${i}"><input name="presets[${i}][name]" value="${i===0?'Old preset':''}"><input name="presets[${i}][line]" value="${i===0?'Old line':''}"><select name="presets[${i}][motion]"><option value=""></option><option value="wave" ${i===0?'selected':''}>Wave</option></select><select name="presets[${i}][expression]"><option value=""></option><option value="smile" ${i===0?'selected':''}>Smile</option></select>`).join('');
let lastDraft=null, lastThumbPost=null, lastSettingsPost=null, uploadedThumbPng=null, thumbPostCount=0, holdThumbPost=false, releaseThumbPost=null;
const initialVersion='a'.repeat(64), refreshedVersion='b'.repeat(64);
const fixtureOptions={handle(req,res,url,send){
 if(url.pathname.startsWith('/admin-assets/')){const name=path.basename(url.pathname);if(!['admin.js','admin.css','interaction-preview.js'].includes(name))return false;send(name.endsWith('.js')?'text/javascript':'text/css',fs.readFileSync(path.join(root,'plugin',name)));return true;}
 if(url.pathname==='/synthetic/thumb-new.png'){send('image/png',uploadedThumbPng||Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jfZkAAAAASUVORK5CYII=','base64'));return true;}
 if(url.pathname==='/admin-preview'){send('text/html',`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/admin-assets/admin.css"></head><body><main class="wzf-mascot-admin"><section class="wzf-mascot-card"><h1>Draft fixture</h1><form method="post"><input type="hidden" name="action" value="wzf_mascot_interaction"><input type="hidden" name="character" value="alpha"><input type="hidden" name="version" value="${initialVersion}">${fields}<button type="submit">Save</button><button type="button" class="wzf-mascot-preview-draft" data-endpoint="/preview-post" data-nonce="synthetic" data-title="Unsaved interaction preview" data-close="Close preview" data-loading="Preparing preview…" data-failed="Preview failed">Try unsaved changes</button></form></section><section class="wzf-mascot-card"><form method="post"><input type="hidden" name="action" value="wzf_mascot_presets"><input type="hidden" name="character" value="alpha"><input type="hidden" name="version" value="${initialVersion}">${presetFields}<button type="button" class="button wzf-mascot-preview-draft" data-endpoint="/preview-post" data-nonce="synthetic" data-title="Unsaved interaction preview" data-close="Close preview" data-loading="Preparing preview…" data-failed="Preview failed">Try unsaved changes</button></form></section></main><script src="/admin-assets/admin.js"></script></body></html>`);return true;}
 if(url.pathname==='/admin-character-workbench'){send('text/html',`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/admin-assets/admin.css"></head><body><main class="wzf-mascot-admin" data-unsaved-message="You have unsaved changes."><section class="wzf-mascot-card"><h2>Character management</h2><div class="wzf-mascot-table"><table class="widefat striped"><tbody><tr><th><span class="wzf-mascot-admin-initials" data-mascot-thumb-for="alpha">Al</span><strong>Synthetic alpha</strong></th></tr></tbody></table></div></section><section class="wzf-mascot-card"><h2>Character thumbnail</h2><span class="wzf-mascot-admin-initials" data-mascot-thumb-for="alpha">Al</span><form method="post" action="/settings-submit"><input type="hidden" name="action" value="wzf_mascot_thumbnail"><input type="hidden" name="character" value="alpha"><input type="hidden" name="version" value="${initialVersion}"></form></section><section class="wzf-mascot-card" aria-labelledby="mascot-edit-title"><h2 id="mascot-edit-title">Character settings · Synthetic alpha</h2><div class="mascot-editor-layout"><form class="mascot-editor-form" method="post" action="/settings-submit"><input type="hidden" name="action" value="wzf_mascot_settings"><input type="hidden" name="character" value="alpha"><input type="hidden" name="version" value="${initialVersion}"><div class="wzf-mascot-fields"><div class="wzf-mascot-field"><label for="mascot-name">Character name</label><input id="mascot-name" name="name" type="text" value="Synthetic alpha" required></div><div class="wzf-mascot-field"><label for="mascot-credit">Credit / source</label><input id="mascot-credit" name="credit" type="text" value="Test"></div><div class="wzf-mascot-field"><label for="mascot-size">Default size (pixels)</label><input id="mascot-size" name="size" type="number" min="140" max="260" step="10" value="180" required></div><div class="wzf-mascot-field"><label for="mascot-offset">Vertical offset (%)</label><input id="mascot-offset" name="offset" type="number" min="-100" max="100" step="any" value="0" required></div><div class="wzf-mascot-field"><label for="mascot-idle">Idle motion (loop)</label><select id="mascot-idle" name="idle"><option value="idle" selected>Idle</option><option value="wave">Wave</option><option value="intro">Intro</option></select></div><div class="wzf-mascot-field"><label for="mascot-welcome">Welcome motion (first display)</label><select id="mascot-welcome" name="welcome"><option value="">None</option><option value="intro" selected>Intro</option><option value="wave">Wave</option></select></div></div><fieldset class="wzf-mascot-greetings"><legend>Greeting motions</legend><div class="wzf-mascot-checks mascot-greeting-list"><div class="mascot-greeting-row"><label><input type="checkbox" name="greetings[]" value="wave" checked> Wave · wave</label><span class="mascot-greeting-controls"><button type="button" class="button button-small mascot-order-up" aria-label="Move up Wave">&#8593;</button><button type="button" class="button button-small mascot-order-down" aria-label="Move down Wave">&#8595;</button></span></div><div class="mascot-greeting-row"><label><input type="checkbox" name="greetings[]" value="intro" checked> Intro · intro</label><span class="mascot-greeting-controls"><button type="button" class="button button-small mascot-order-up" aria-label="Move up Intro">&#8593;</button><button type="button" class="button button-small mascot-order-down" aria-label="Move down Intro">&#8595;</button></span></div></div></fieldset><details class="mascot-advanced" open><summary>Advanced rendering and terms anchor</summary><div class="wzf-mascot-fields"><div class="wzf-mascot-field"><label for="mascot-render-scale">Render scale (0.25–4.0)</label><input id="mascot-render-scale" name="render_scale" type="number" min="0.25" max="4" step="0.05" value="1"></div><div class="wzf-mascot-field"><label for="mascot-render-x">Horizontal render offset (-2.0–2.0)</label><input id="mascot-render-x" name="render_x" type="number" min="-2" max="2" step="0.05" value="0"></div><div class="wzf-mascot-field"><label for="mascot-render-y">Vertical render offset (-2.0–2.0)</label><input id="mascot-render-y" name="render_y" type="number" min="-2" max="2" step="0.05" value="0"></div><div class="wzf-mascot-field"><label for="mascot-terms-anchor">Terms anchor (optional)</label><input id="mascot-terms-anchor" name="terms_anchor" type="text" value=""></div></div><p><input type="hidden" name="webgl2_present" value="1"><label><input id="mascot-webgl2" type="checkbox" name="webgl2" value="1"> Prefer WebGL 2 renderer</label></p></details><p class="submit"><button type="submit" class="button button-primary">Save character settings</button></p></form><aside class="mascot-editor-preview" aria-label="Live model preview"><h3>Live model preview</h3><div class="mascot-preview-placeholder"><p class="description">Nothing is loaded until you start.</p><button type="button" class="button button-primary mascot-live-preview-start" data-nonce="synthetic" data-endpoint="/preview-post" data-thumbnail-nonce="thumb-nonce" data-thumbnail-endpoint="/thumbnail-post" data-character="alpha" data-title="Live model preview" data-loading="Preparing preview…" data-rebuilding="Rebuilding preview for renderer change…" data-failed="Preview failed" data-uploading="Saving captured thumbnail…" data-upload-failed="Thumbnail upload failed." data-thumb-alt="Thumbnail of Synthetic alpha">Start live preview</button></div><p class="mascot-preview-status" role="status" aria-live="polite"></p><div class="mascot-preview-stage" hidden></div></aside></div></section></main><script src="/admin-assets/admin.js"></script></body></html>`);return true;}
 if(url.pathname==='/thumbnail-post'){const chunks=[];req.on('data',b=>chunks.push(b));req.on('end',()=>{
  thumbPostCount++;
  const buf=Buffer.concat(chunks), raw=buf.toString('latin1');
  const pngStart=buf.indexOf(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]));
  const iend=pngStart>=0?buf.indexOf(Buffer.from('IEND'),pngStart):-1;
  if(pngStart>=0&&iend>pngStart)uploadedThumbPng=buf.subarray(pngStart,iend+8);
  lastThumbPost={hasResponseJson:raw.includes('name="response"\r\n\r\njson'),hasRights:raw.includes('name="rights"\r\n\r\n1'),hasVersion:raw.includes(initialVersion),hasPng:pngStart>=0};
  const respond=()=>send('application/json',JSON.stringify({success:true,data:{thumbnailUrl:'/synthetic/thumb-new.png',version:refreshedVersion,notice:'Thumbnail uploaded and re-encoded.'}}));
  if(holdThumbPost){holdThumbPost=false;releaseThumbPost=respond;}else respond();
 });return true;}
 if(url.pathname==='/settings-submit'){let body='';req.on('data',b=>body+=b);req.on('end',()=>{
  const params=new URLSearchParams(body);
  lastSettingsPost={version:params.get('version'),name:params.get('name'),greetings:params.getAll('greetings[]')};
  send('text/html','<!doctype html><p id="submitted-ok">Saved</p>');
 });return true;}
 if(url.pathname==='/preview-post'){let body='';req.on('data',b=>body+=b);req.on('end',()=>{
  const input=new URLSearchParams(body);lastDraft=JSON.parse(input.get('draft'));
  const isChar=Object.hasOwn(lastDraft,'character');
  const charOpts=isChar?lastDraft.character:{};
  const plan={mode:isChar?'character':'interaction',autoStart:isChar,name:'Synthetic alpha',root:'/synthetic/resources/alpha/',core:'/synthetic/core.js',engine:'/synthetic/engine.js',shaders:'/synthetic/shaders/',terms:'/terms',options:{name:'Synthetic alpha',idle:charOpts.idle||'idle',welcome:charOpts.welcome??'intro',greetings:charOpts.greetings||['wave'],size:charOpts.size||180,offset:charOpts.offset||0,renderScale:charOpts.renderScale||1,renderX:charOpts.renderX||0,renderY:charOpts.renderY||0,webgl2:charOpts.webgl2===true,captureAllowed:isChar,file:'fixture.model3.json'},motions:[{id:'idle',label:'Idle'},{id:'wave',label:'Wave'},{id:'intro',label:'Intro'}],eventLabels:Object.fromEntries(events.map(x=>[x,x])),dialogue:lastDraft.dialogue||{},presets:lastDraft.presets||[{id:'saved',name:'Saved preset',motion:'wave',expression:'smile',line:'Saved line'}],motionCount:3,expressionCount:1};
  const php=`define('ABSPATH','/fixture/');function __($s,$d=null){return $s;}function add_action(...$a){}function plugins_url($p,$f){return '/admin-assets';}function esc_url($s){return htmlspecialchars($s,ENT_QUOTES);}function wp_json_encode($v,$f=0){return json_encode($v,$f);}require ${JSON.stringify(path.join(root,'plugin/includes/interaction-preview.php'))};echo wzf_mascot_preview_document(json_decode(base64_decode('${Buffer.from(JSON.stringify(plan)).toString('base64')}'),true));`;
  let html=execFileSync('php',['-r',php],{encoding:'utf8'});
  html=html.replace('</head>',`<script>window.__mascotFixture={events:[],holdCreate:false,holdPlay:false,pendingCreates:[],pendingPlays:[],gpuQueries:0};</script></head>`);send('text/html',html);
 });return true;}
 return false;
}};
(async()=>{const fixture=await startFixture(fixtureOptions);const browser=await chromium.launch({executablePath:process.env.MASCOT_CHROMIUM});const context=await browser.newContext({viewport:{width:1440,height:900}});const page=await context.newPage();const errors=[];page.on('pageerror',error=>errors.push(error.message));let checks=0;try{
 await page.goto(fixture.origin+'/admin-preview');await page.locator('[name="dialogue[welcome][lines]"]').fill('Unsaved first\nUnsaved second');await page.locator('[name="dialogue[idle][motions][]"]').selectOption('wave');await page.locator('[name="dialogue[click][lines]"]').fill('Click one\nClick two');
 const dirty=()=>page.evaluate(()=>{const e=new Event('beforeunload',{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented;});assert.equal(await dirty(),true);
 await page.getByRole('button',{name:'Try unsaved changes',exact:true}).first().click();const frame=page.frameLocator('iframe');await frame.getByRole('button',{name:'Start preview',exact:true}).waitFor();
 assert.equal(await frame.locator('.wzf-mascot-preview-initial').isVisible(),true);assert.equal(await frame.getByRole('button',{name:'Start preview',exact:true}).evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(53, 100, 84)');assert.equal(fixture.requests.some(r=>r.path.startsWith('/synthetic/')),false);assert.deepEqual(lastDraft.dialogue.idle.motions,['wave']);assert.equal(await dirty(),true);checks++;
 const parentScroll=await page.evaluate(()=>scrollY);await frame.getByRole('button',{name:'Start preview',exact:true}).click();await frame.getByRole('button',{name:'Simulate trigger',exact:true}).waitFor({state:'visible'});
 await page.waitForFunction(()=>document.querySelector('iframe').contentDocument.querySelector('[role="status"]').textContent==='Choose a draft rule or preset to try.');
 const child=()=>page.frames().find(f=>f.parentFrame());assert.equal(await frame.locator('.wzf-mascot-preview-initial').isHidden(),true);
 const visibleCanvas=async()=>{const geometry=await child().evaluate(()=>{const c=document.querySelector('canvas').getBoundingClientRect(),controls=document.querySelector('.wzf-mascot-preview-controls').getBoundingClientRect();return {top:c.top,bottom:c.bottom,height:c.height,viewport:innerHeight,controlsTop:controls.top,controlsBottom:controls.bottom,scroll:scrollY};});assert.equal(geometry.height,360);assert.ok(geometry.top>=0&&geometry.bottom<=geometry.viewport,JSON.stringify(geometry));assert.ok(geometry.controlsTop>=0&&geometry.controlsBottom<=geometry.viewport,JSON.stringify(geometry));assert.ok(geometry.scroll>0);};await visibleCanvas();assert.equal(await page.evaluate(()=>scrollY),parentScroll);
 await frame.getByRole('button',{name:'Simulate trigger',exact:true}).click();await frame.locator('.wzf-mascot-preview-line').filter({hasText:'Unsaved first'}).waitFor();
 await child().waitForFunction(()=>window.__mascotFixture.events.some(e=>e.type==='play-complete'&&e.resource==='intro'));
 await frame.getByRole('button',{name:'Simulate trigger',exact:true}).click();await frame.locator('.wzf-mascot-preview-line').filter({hasText:'Unsaved second'}).waitFor();
 await frame.locator('select').selectOption('1');await frame.getByRole('button',{name:'Simulate trigger',exact:true}).click();await frame.locator('.wzf-mascot-preview-line').filter({hasText:'Click one'}).waitFor();await frame.getByRole('button',{name:'Simulate trigger',exact:true}).click();await frame.locator('.wzf-mascot-preview-line').filter({hasText:'Click two'}).waitFor();checks++;
 await frame.locator('select').selectOption('6');await frame.getByRole('button',{name:'Simulate trigger',exact:true}).click();await child().waitForFunction(()=>window.__mascotFixture.events.some(e=>e.type==='play-complete'&&e.resource==='wave'));if(out)await page.screenshot({path:path.join(out,'preview-desktop.png')});checks++;
 await frame.getByRole('button',{name:'Pause',exact:true}).click();assert.equal(await frame.getByRole('button',{name:'Simulate trigger',exact:true}).isDisabled(),true);await frame.getByRole('button',{name:'Resume',exact:true}).click();
 assert.equal(await child().evaluate(()=>{const e=new Event('webglcontextlost',{cancelable:true});document.querySelector('canvas').dispatchEvent(e);return e.defaultPrevented;}),true);assert.equal(await frame.locator('canvas').isHidden(),true);await frame.getByRole('button',{name:'Start preview',exact:true}).click();await child().waitForFunction(()=>document.querySelector('[role="status"]').textContent==='Choose a draft rule or preset to try.');
 await child().evaluate(()=>document.querySelector('canvas').dispatchEvent(new Event('mascoterror')));assert.equal(await frame.locator('canvas').isHidden(),true);await frame.getByRole('button',{name:'Start preview',exact:true}).click();await child().waitForFunction(()=>document.querySelector('[role="status"]').textContent==='Choose a draft rule or preset to try.');checks++;
 await frame.getByRole('button',{name:'End preview',exact:true}).click();assert.equal(await frame.locator('.wzf-mascot-preview-initial').isVisible(),true);await child().evaluate(()=>{window.__mascotFixture.holdCreate=true;});await frame.getByRole('button',{name:'Start preview',exact:true}).click();await child().waitForFunction(()=>window.__mascotFixture.pendingCreates.length===1);
 await frame.getByRole('button',{name:'End preview',exact:true}).click();const oldCount=await child().evaluate(()=>window.__mascotFixture.events.filter(e=>e.type==='destroy').length);await child().evaluate(()=>window.__mascotFixture.pendingCreates.shift()());await child().waitForFunction(n=>window.__mascotFixture.events.filter(e=>e.type==='destroy').length>n,oldCount);assert.equal(await frame.locator('canvas').isHidden(),true);checks++;
 await frame.getByRole('button',{name:'Start preview',exact:true}).focus();
 // Spoofed cross-origin close message must be ignored by modal preview handler.
 await page.evaluate(()=>{const f=document.querySelector('dialog iframe');window.dispatchEvent(new MessageEvent('message',{origin:'https://evil.invalid',source:f.contentWindow,data:{type:'wzf-mascot-preview-close'}}));});
 assert.equal(await page.locator('dialog').count(),1,'Cross-origin preview close message must be ignored');
 await page.keyboard.press('Escape');await page.locator('dialog').waitFor({state:'detached'});assert.equal(await dirty(),true);checks++;
 await page.setViewportSize({width:390,height:844});await page.getByRole('button',{name:'Try unsaved changes',exact:true}).first().click();await frame.getByRole('button',{name:'Start preview',exact:true}).waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 const mobileParentScroll=await page.evaluate(()=>scrollY);await frame.getByRole('button',{name:'Start preview',exact:true}).click();await child().waitForFunction(()=>document.querySelector('[role="status"]').textContent==='Choose a draft rule or preset to try.');await visibleCanvas();assert.equal(await page.evaluate(()=>scrollY),mobileParentScroll);
 if(out)await page.screenshot({path:path.join(out,'preview-mobile.png')});await page.getByRole('button',{name:'Close preview',exact:true}).click();checks++;
 await page.setViewportSize({width:1440,height:900});await page.locator('[name="presets[0][line]"]').fill('Unsaved preset line');await page.getByRole('button',{name:'Try unsaved changes',exact:true}).last().click();await frame.getByRole('button',{name:'Start preview',exact:true}).waitFor();assert.equal(lastDraft.presets[0].line,'Unsaved preset line');await frame.getByRole('button',{name:'Start preview',exact:true}).click();await child().waitForFunction(()=>document.querySelector('[role="status"]').textContent==='Choose a draft rule or preset to try.');await frame.getByRole('button',{name:'Simulate trigger',exact:true}).click();await child().waitForFunction(()=>window.__mascotFixture.events.filter(e=>e.type==='play-complete').length===2);assert.equal(await frame.locator('.wzf-mascot-preview-line').textContent(),'Unsaved preset line');await page.getByRole('button',{name:'Close preview',exact:true}).click();checks++;
 let held;await page.route('**/preview-post',route=>{held=route;});await page.getByRole('button',{name:'Try unsaved changes',exact:true}).first().evaluate(button=>button.click());await page.getByText('Preparing preview…',{exact:true}).waitFor();while(!held)await page.waitForTimeout(5);await page.getByRole('button',{name:'Close preview',exact:true}).click();await held.fulfill({status:200,body:'<h1>stale</h1>'}).catch(()=>{});assert.equal(await page.locator('iframe').count(),0);assert.equal(await dirty(),true);checks++;
 await page.clock.install();held=null;await page.getByRole('button',{name:'Try unsaved changes',exact:true}).first().evaluate(button=>button.click());await page.getByText('Preparing preview…',{exact:true}).waitFor();await page.clock.runFor(15001);await page.getByText('Preview failed',{exact:true}).waitFor();assert.equal(await dirty(),true);await page.getByRole('button',{name:'Close preview',exact:true}).click();checks++;
 // Character settings workbench: 1-click inline preview, live postMessage transform,
 // WebGL 2 auto-rebuild, greetings reorder, and in-place thumbnail snapshot.
 const wbPage=await context.newPage();wbPage.on('pageerror',error=>errors.push(error.message));
 const reqBeforeWb=fixture.requests.length;
 await wbPage.setViewportSize({width:1440,height:900});
 await wbPage.goto(fixture.origin+'/admin-character-workbench');
 assert.equal(fixture.requests.slice(reqBeforeWb).some(r=>r.path.startsWith('/synthetic/')),false,'Opening workbench must make zero /synthetic/ requests');
 assert.equal(await wbPage.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'Desktop workbench overflow');
 const wbDirty=()=>wbPage.evaluate(()=>{const e=new Event('beforeunload',{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented;});
 assert.equal(await wbDirty(),false);
 // 1-click start inline live preview.
 await wbPage.getByRole('button',{name:'Start live preview',exact:true}).click();
 const wbFrame=wbPage.frameLocator('.mascot-preview-frame');
 await wbFrame.locator('canvas').waitFor({state:'visible'});
 const wbChild=()=>wbPage.frames().find(f=>f.parentFrame());
 await wbChild().waitForFunction(()=>document.querySelector('[role="status"]').textContent==='Live preview ready. Adjust layout or rendering on the left.');
 // Editing renderScale/renderX/renderY sends live transform postMessage without reloading iframe.
 await wbPage.locator('#mascot-render-scale').fill('1.4');
 await wbPage.locator('#mascot-render-x').fill('-0.2');
 await wbPage.locator('#mascot-render-y').fill('0.3');
 await wbChild().waitForFunction(()=>window.__mascotFixture.events.some(e=>e.type==='transform'&&Math.abs(e.renderScale-1.4)<1e-6&&Math.abs(e.renderX+0.2)<1e-6&&Math.abs(e.renderY-0.3)<1e-6));
 assert.equal(await wbChild().evaluate(()=>window.__mascotFixture.events.filter(e=>e.type==='create-start').length),1,'Transform update must not rebuild iframe');
 // Clearing renderScale/renderX/renderY resets live preview transform back to defaults (1, 0, 0).
 await wbPage.locator('#mascot-render-scale').fill('');
 await wbPage.locator('#mascot-render-x').fill('');
 await wbPage.locator('#mascot-render-y').fill('');
 await wbChild().waitForFunction(()=>{const list=window.__mascotFixture.events.filter(e=>e.type==='transform');const last=list[list.length-1];return last&&last.renderScale===1&&last.renderX===0&&last.renderY===0;});
 // Updating size up to 240 scales preview framing beyond old 200px cap.
 await wbPage.locator('#mascot-size').fill('240');
 await wbChild().waitForFunction(()=>document.querySelector('canvas').style.width==='240px');
 await wbPage.locator('#mascot-size').fill('180');
 await wbChild().waitForFunction(()=>document.querySelector('canvas').style.width==='180px');
 // Toggling webgl2 when rebuild POST fails clears the stopped iframe and restores the start placeholder.
 await wbPage.route('**/preview-post',route=>route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({success:false,data:{message:'Simulated rebuild failure'}})}),{times:1});
 await wbPage.locator('#mascot-webgl2').check();
 await wbPage.locator('.mascot-preview-status').filter({hasText:'Simulated rebuild failure'}).waitFor();
 assert.equal(await wbPage.locator('.mascot-preview-frame').count(),0,'Failed rebuild must remove stale iframe');
 assert.equal(await wbPage.locator('.mascot-preview-placeholder').isVisible(),true,'Failed rebuild must restore start placeholder');
 // Clicking Start live preview recovers cleanly with webgl2: true.
 await wbPage.getByRole('button',{name:'Start live preview',exact:true}).click();
 await wbPage.waitForFunction(()=>{const f=document.querySelector('.mascot-preview-frame');return f&&f.contentWindow&&f.contentWindow.__mascotFixture?.events?.some(e=>e.type==='create-start'&&e.webgl2===true);});
 await wbChild().waitForFunction(()=>document.querySelector('[role="status"]').textContent==='Live preview ready. Adjust layout or rendering on the left.');
 // Reorder greetings[] via Move Up changes DOM order and marks form dirty.
 await wbPage.getByRole('button',{name:'Move up Intro',exact:true}).click();
 const orderAfterMove=await wbPage.locator('input[name="greetings[]"]').evaluateAll(els=>els.map(el=>el.value));
 assert.deepEqual(orderAfterMove,['intro','wave']);
 assert.equal(await wbDirty(),true);
 // Edit character name unsaved, then capture frame as thumbnail in-place.
 await wbPage.locator('#mascot-name').fill('Unsaved Alpha Name');
 const captureBtn=wbFrame.getByRole('button',{name:'Capture frame as thumbnail',exact:true});
 assert.equal(await captureBtn.isDisabled(),true,'Capture must stay gated until rights checkbox is checked');
 await wbFrame.getByLabel('I have the right to use this frame as the character thumbnail on this site.',{exact:true}).check();
 assert.equal(await captureBtn.isDisabled(),false);
 // Hold upload in flight to verify capture stays locked until parent upload finishes.
 holdThumbPost=true;thumbPostCount=0;
 await captureBtn.click();
 while(!releaseThumbPost)await wbPage.waitForTimeout(10);
 assert.equal(await captureBtn.isDisabled(),true,'Capture button must remain disabled while thumbnail upload is in flight');
 assert.equal(thumbPostCount,1);
 releaseThumbPost();releaseThumbPost=null;
 await wbPage.locator('.mascot-preview-status').filter({hasText:'Thumbnail uploaded and re-encoded.'}).waitFor();
 assert.equal(await captureBtn.isDisabled(),false,'Capture button must re-enable after upload finishes');
 assert.equal(thumbPostCount,1);
 assert.deepEqual(lastThumbPost,{hasResponseJson:true,hasRights:true,hasVersion:true,hasPng:true});
 // Verify all thumbnail slots updated to <img> and all hidden version inputs refreshed in-place.
 const thumbSrcs=await wbPage.locator('img[data-mascot-thumb-for="alpha"]').evaluateAll(els=>els.map(el=>el.getAttribute('src')));
 assert.deepEqual(thumbSrcs,['/synthetic/thumb-new.png','/synthetic/thumb-new.png']);
 const versions=await wbPage.locator('input[name="version"]').evaluateAll(els=>els.map(el=>el.value));
 assert.deepEqual(versions,[refreshedVersion,refreshedVersion]);
 assert.equal(await wbPage.locator('#mascot-name').inputValue(),'Unsaved Alpha Name','Unsaved form edits must stay intact');
 assert.equal(await wbDirty(),true);
 if(out)await wbPage.screenshot({path:path.join(out,'workbench-desktop-1440.png'),fullPage:true});
 await wbPage.setViewportSize({width:390,height:844});
 assert.equal(await wbPage.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'Mobile workbench overflow');
 if(out)await wbPage.screenshot({path:path.join(out,'workbench-mobile-390.png'),fullPage:true});
 // Subsequent left-form submission succeeds using the refreshed version and reordered greetings.
 await wbPage.setViewportSize({width:1440,height:900});
 await wbPage.getByRole('button',{name:'Save character settings',exact:true}).click();
 await wbPage.locator('#submitted-ok').waitFor();
 assert.deepEqual(lastSettingsPost,{version:refreshedVersion,name:'Unsaved Alpha Name',greetings:['intro','wave']});
 await wbPage.close();checks++;
 assert.deepEqual(errors,[]);console.log(JSON.stringify({complete:true,checks,syntheticOnly:true,realRenderingTested:false}));
 }catch(error){console.error('Preview diagnostic:',await page.locator('dialog').allTextContents());throw error;}finally{await context.close();await browser.close();await fixture.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
