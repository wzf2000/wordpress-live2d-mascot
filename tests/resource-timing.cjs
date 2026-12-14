// No SDK/model needed: exercise the actual bounded resource implementation.
const assert=require('node:assert/strict');
const {resource,decodeImage,bounded,RESOURCE_TIMEOUT_MS,textureResource,uploadTexture,loadIndexedTextures,allShaderProgramsReady}=require(process.argv[2]);
const {texturePlan,firstTexture,fullTexture}=require(process.argv[2]);
const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
let checks=0;
let complete=false;
process.once('beforeExit',()=>{
  if(!complete && !process.exitCode){
    console.error('Resource tests exited with an unresolved promise after '+checks+' checks');
    process.exitCode=1;
  }
});
const trace=ordinal=>{const events=[];return {events,span:{ordinal,finish:(error,bodyBytes=null)=>events.push({code:error?.name==='AbortError'?'cancelled':error?.code||null,bodyBytes})}};};
(async()=>{
 const original={fetch:global.fetch,setTimeout:global.setTimeout,clearTimeout:global.clearTimeout,Image:global.Image};
 const timers=new Map();let sequence=0;
 global.setTimeout=(fn,ms)=>{const id=++sequence;timers.set(id,{fn,ms});return id;};
 global.clearTimeout=id=>timers.delete(id);
 const findTimer=ms=>[...timers.entries()].find(([,v])=>v.ms===ms);
 const fire=async ms=>{
  await flush();
  const timer=findTimer(ms);
  assert(timer,'No pending '+ms+' ms timer');
  timers.delete(timer[0]);timer[1].fn();await flush();
 };
 const exhaustRetry=async (promise, predicate)=>{
  const rejected=assert.rejects(promise,predicate);
  await fire(400);await rejected;
  assert.equal(timers.size,0);
 };
 const expire=()=>{const pending=[...timers.values()];timers.clear();for(const {fn} of pending)fn();};
 try {
  assert.equal(RESOURCE_TIMEOUT_MS,15000);
  const slow=deferred(),fast=deferred();global.fetch=url=>url==='slow'?slow.promise:fast.promise;
  const a=trace(1),b=trace(2),signal=new AbortController().signal;
  const pa=resource('slow',signal,'blob',a.span),pb=resource('fast',signal,'bytes',b.span);
  fast.resolve(new Response('abc'));await pb;assert.equal(a.events.length,0);assert.deepEqual(b.events,[{code:null,bodyBytes:3}]);
  slow.resolve(new Response('four'));await pa;assert.deepEqual(a.events,[{code:null,bodyBytes:4}]);checks++;
  const body=deferred();global.fetch=async()=>({ok:true,arrayBuffer:()=>body.promise});
  const hanging=trace(3),pending=resource('body',signal,'bytes',hanging.span);const rejected=assert.rejects(pending,e=>e.code==='timeout');await flush();
  assert.equal(hanging.events.length,0,'HTTP headers do not settle body timing');expire();await rejected;
  assert.deepEqual(hanging.events,[{code:'timeout',bodyBytes:null}]);body.resolve(new ArrayBuffer(25));await flush();assert.equal(hanging.events.length,1);checks++;
  global.fetch=async()=>new Response('bad',{status:503});const http=trace(4);
  await exhaustRetry(resource('http',signal,'bytes',http.span),e=>e.code==='http');assert.deepEqual(http.events,[{code:'http',bodyBytes:null}]);checks++;
  global.fetch=async()=>{throw Error('private url/token');};const network=trace(5);
  await exhaustRetry(resource('network',signal,'bytes',network.span),e=>e.code==='network');assert.deepEqual(network.events,[{code:'network',bodyBytes:null}]);checks++;
  global.fetch=async()=>new Response(new Uint8Array([0xff,0x61]));const text=trace(6);
  assert.equal(await resource('text',signal,'text',text.span),'\ufffda');assert.equal(text.events[0].bodyBytes,2,'count raw body bytes, not UTF-8 re-encoding');checks++;
  let image;global.Image=class{constructor(){image=this;}set src(value){this.source=value;}};
  const decoding=trace(7),decoded=decodeImage(new Blob(['png']),signal,decoding.span);const decodeRejected=assert.rejects(decoded,e=>e.code==='timeout');await flush();const late=image.onload;
  expire();await decodeRejected;assert.equal(decoding.events.length,1);assert.equal(decoding.events[0].code,'timeout');late();await flush();assert.equal(decoding.events.length,1);checks++;
  const active=new AbortController(),cancelled=trace(8),work=deferred();const cancellation=bounded(()=>work.promise,active.signal,15000,cancelled.span);const aborted=assert.rejects(cancellation,e=>e.name==='AbortError');await flush();active.abort();await aborted;work.resolve('late');await flush();assert.deepEqual(cancelled.events,[{code:'cancelled',bodyBytes:null}]);checks++;
  const already=new AbortController();already.abort();const early=trace(9);await assert.rejects(resource('never',already.signal,'bytes',early.span),e=>e.name==='AbortError');assert.equal(early.events.length,1);checks++;
  global.fetch=async()=>new Response('no observer');await resource('plain',signal);assert.equal(timers.size,0);checks++;
  global.fetch=async()=>new Response('ok');assert.equal(await resource('observer-throws',signal,'text',{ordinal:1,finish(){throw Error('bad observer');}}),'ok');checks++;
  const getter=trace(10);assert.equal(await bounded(async()=>42,signal,15000,getter.span,()=>{throw Error('bad metric getter');}),42);assert.deepEqual(getter.events,[{code:null,bodyBytes:null}]);checks++;
  const safe = code => error => error.name === 'ResourceError' && error.code === code && !/private|vendor|https:/.test(error.message);
  global.fetch=async()=>{throw Error('https://private/token');};
  await exhaustRetry(textureResource('private',signal),safe('texture-download'));checks++;
  global.fetch=async()=>new Response('missing',{status:404});
  await assert.rejects(textureResource('private',signal),error=>safe('texture-download')(error)&&error.message.includes('missing'));checks++;
  global.fetch=async()=>new Response('busy',{status:503});
  await exhaustRetry(textureResource('busy',signal),error=>safe('texture-download')(error)&&error.message.includes('Retry later'));checks++;
  const bad=decodeImage(new Blob(['bad']),signal);const badRejected=assert.rejects(bad,safe('texture-decode'));await flush();image.onerror();await badRejected;checks++;
  // Advance the idle timer without waiting minutes of wall time. A flowing body
  // may outlast the old 15 s deadline but can never reset the absolute timer.
  {
    let stream, calls=0;
    global.fetch=async(_,opts)=>{
      calls++;assert.equal(opts.credentials,'omit');
      return new Response(new ReadableStream({start(c){stream=c;}}));
    };
    const obs=trace(20), download=resource('stream',signal,'text',obs.span);
    await flush();
    const hard=findTimer(240000)[0], idle=findTimer(15000)[0];
    stream.enqueue(new Uint8Array(0));await flush();assert.equal(findTimer(15000)[0],idle);
    stream.enqueue(Uint8Array.of(0xe4));await flush();
    assert.notEqual(findTimer(15000)[0],idle);assert.equal(findTimer(240000)[0],hard);
    stream.enqueue(Uint8Array.of(0xb8,0xad));stream.close();
    assert.equal(await download,'中');assert.equal(calls,1);
    assert.deepEqual(obs.events,[{code:null,bodyBytes:3}]);assert.equal(timers.size,0);checks++;
    const slow=resource('endless',signal,'bytes');await flush();
    stream.enqueue(Uint8Array.of(1));await flush();
    const hardStop=assert.rejects(slow,e=>e.code==='timeout');
    await fire(240000);await hardStop;assert.equal(timers.size,0);assert.equal(calls,2);checks++;
    const retry=trace(21), next=resource('idle',signal,'blob',retry.span);
    await flush();stream.enqueue(Uint8Array.of(0));await flush();
    await fire(15000);await fire(400);assert.equal(calls,4);
    const secondIdle=findTimer(45000)[0];
    assert(!findTimer(15000),'First idle timer cannot cancel the retry');
    stream.enqueue(Uint8Array.of(7,3));await flush();
    assert.notEqual(findTimer(45000)[0],secondIdle);
    stream.close();
    assert.deepEqual([...new Uint8Array(await (await next).arrayBuffer())],[7,3]);
    assert.deepEqual(retry.events,[{code:null,bodyBytes:2}]);assert.equal(timers.size,0);checks++;
    const stalled=assert.rejects(resource('two-stalls',signal),e=>e.code==='timeout');
    await fire(15000);await fire(400);await fire(45000);
    await stalled;assert.equal(calls,6);assert.equal(timers.size,0);checks++;
    const owner=new AbortController();
    const interrupted=assert.rejects(resource('abort-retry',owner.signal),e=>e.name==='AbortError');
    await fire(15000);await fire(400);assert(findTimer(45000));owner.abort();
    await interrupted;assert.equal(calls,8);assert.equal(timers.size,0);checks++;
  }
  {
    let count=0;
    global.fetch=async()=>{count++;return new Response('busy',{status:503});};
    const stop=new AbortController(), span=trace(22);
    const p=assert.rejects(resource('cancel',stop.signal,'bytes',span.span),e=>e.name==='AbortError');
    await flush();assert(findTimer(400));stop.abort();await p;
    assert.equal(count,1);assert.equal(timers.size,0);
    assert.deepEqual(span.events,[{code:'cancelled',bodyBytes:null}]);checks++;
    for(const status of [403,404,429,503]){
      count=0;
      global.fetch=async()=>{count++;return new Response('no',{status,headers:status===503?{'Retry-After':'10'}:{}});};
      await assert.rejects(resource('no-retry',signal),e=>e.code==='http');
      assert.equal(count,1);assert.equal(timers.size,0);
    }
    checks++;
    count=0;global.fetch=async()=>++count===1?new Response('unavailable',{status:502}):new Response('loaded');
    const success=resource('temporary',signal,'text');await fire(400);
    assert.equal(await success,'loaded');assert.equal(count,2);assert.equal(timers.size,0);checks++;
    count=0;
    global.fetch=async()=>{count++;return new Response(new ReadableStream({start(c){c.error(Error('interrupted'));}}));};
    await exhaustRetry(resource('broken-stream',signal),e=>e.code==='network');
    assert.equal(count,2);checks++;
  }
  const makeGL=(mode='ok')=>{
    const calls={created:0,deleted:0,uploaded:0,errors:0};let lost=mode==='lost';
    const gl={NO_ERROR:0,MAX_TEXTURE_SIZE:1,TEXTURE_2D:2,
      getParameter:()=>mode==='capability-throws'?(()=>{throw Error('vendor private');})():2048,
      isContextLost:()=>lost,
      getError:()=>{calls.errors++;return (mode==='stale-error'||(mode==='silent-error'&&calls.uploaded))?1285:0;},
      createTexture:()=>{calls.created++;if(mode==='create-null')return null;if(mode==='create-throws')throw Error('vendor private');return {};},
      deleteTexture:()=>calls.deleted++,bindTexture:()=>{},pixelStorei:()=>{},texParameteri:()=>{},
      texImage2D:()=>{calls.uploaded++;if(mode==='upload-throws')throw Error('vendor private');if(mode==='upload-lost')lost=true;},
    };return {gl,calls};
  };
  const valid={naturalWidth:2048,naturalHeight:1024,width:1,height:1};
  for(const mode of ['ok','lost','stale-error','silent-error','create-null','create-throws','upload-throws','upload-lost','capability-throws']) {
    const {gl,calls}=makeGL(mode);
    if(mode==='ok'){assert(uploadTexture(gl,valid,signal));assert.equal(calls.uploaded,1);assert.equal(calls.deleted,0);}
    else {assert.throws(()=>uploadTexture(gl,valid,signal),safe(mode.includes('lost')?'context-lost':'texture-upload'));assert.equal(calls.deleted,['silent-error','upload-throws','upload-lost'].includes(mode)?1:0);}
    assert(calls.errors<=2,'never drain driver errors in an unbounded loop');checks++;
  }
  for(const size of [{naturalWidth:2049,naturalHeight:1},{naturalWidth:1,naturalHeight:4096},{naturalWidth:0,naturalHeight:2},{naturalWidth:NaN,naturalHeight:2}]){
    const {gl,calls}=makeGL();assert.throws(()=>uploadTexture(gl,size,signal),safe(size.naturalWidth===0||Number.isNaN(size.naturalWidth)?'texture-decode':'texture-size'));assert.equal(calls.created,0);checks++;
  }
  const {gl,calls}=makeGL();const stop=new AbortController();gl.texImage2D=()=>stop.abort();
  assert.throws(()=>uploadTexture(gl,valid,stop.signal),e=>e.name==='AbortError');assert.equal(calls.deleted,1);checks++;
  // WebGL 1 POT enables trilinear mipmap + 4x capped anisotropic filtering; WebGL 1 NPOT falls back to LINEAR; WebGL 2 NPOT enables mipmap.
  const makeMipGL=(isWebGL2=false,anisoMax=16)=>{
    const calls={mipmaps:0,errors:0,params:[],aniso:null};
    class FakeWebGL2 {}
    const proto=isWebGL2?FakeWebGL2.prototype:Object.prototype;
    const g=Object.create(proto);
    Object.assign(g,{NO_ERROR:0,MAX_TEXTURE_SIZE:1,TEXTURE_2D:2,TEXTURE_MIN_FILTER:3,TEXTURE_MAG_FILTER:4,TEXTURE_WRAP_S:5,TEXTURE_WRAP_T:6,LINEAR:10,LINEAR_MIPMAP_LINEAR:11,CLAMP_TO_EDGE:12,RGBA:13,UNSIGNED_BYTE:14,UNPACK_PREMULTIPLY_ALPHA_WEBGL:15,
      getParameter:(p)=>p===99?anisoMax:4096,isContextLost:()=>false,
      getError:()=>{calls.errors++;return 0;},createTexture:()=>({}),deleteTexture:()=>{},bindTexture:()=>{},pixelStorei:()=>{},texImage2D:()=>{},
      generateMipmap:()=>{calls.mipmaps++;},
      texParameteri:(_t,p,v)=>{calls.params.push([p,v]);},
      texParameterf:(_t,p,v)=>{if(p===98)calls.aniso=v;},
      getExtension:(name)=>anisoMax!==null&&name==='EXT_texture_filter_anisotropic'?{MAX_TEXTURE_MAX_ANISOTROPY_EXT:99,TEXTURE_MAX_ANISOTROPY_EXT:98}:null,
    });
    return {gl:g,calls,FakeWebGL2};
  };
  const potGl=makeMipGL(false,16);
  assert(uploadTexture(potGl.gl,{naturalWidth:2048,naturalHeight:1024,width:1,height:1},signal));
  assert.equal(potGl.calls.mipmaps,1);
  assert(potGl.calls.params.some(([p,v])=>p===potGl.gl.TEXTURE_MIN_FILTER&&v===potGl.gl.LINEAR_MIPMAP_LINEAR));
  assert.equal(potGl.calls.aniso,4);
  assert(potGl.calls.errors<=2);checks++;
  const npotGl1=makeMipGL(false,16);
  assert(uploadTexture(npotGl1.gl,{naturalWidth:1000,naturalHeight:600,width:1,height:1},signal));
  assert.equal(npotGl1.calls.mipmaps,0);
  assert(npotGl1.calls.params.some(([p,v])=>p===npotGl1.gl.TEXTURE_MIN_FILTER&&v===npotGl1.gl.LINEAR));
  assert.equal(npotGl1.calls.aniso,null);
  assert(npotGl1.calls.errors<=2);checks++;
  const prevWebGL2=global.WebGL2RenderingContext;
  try {
    const npotGl2=makeMipGL(true,null);
    global.WebGL2RenderingContext=npotGl2.FakeWebGL2;
    assert(uploadTexture(npotGl2.gl,{naturalWidth:1000,naturalHeight:600,width:1,height:1},signal));
    assert.equal(npotGl2.calls.mipmaps,1);
    assert(npotGl2.calls.params.some(([p,v])=>p===npotGl2.gl.TEXTURE_MIN_FILTER&&v===npotGl2.gl.LINEAR_MIPMAP_LINEAR));
    assert.equal(npotGl2.calls.aniso,null);
    assert(npotGl2.calls.errors<=2);checks++;
  } finally { global.WebGL2RenderingContext=prevWebGL2; }
  // Out-of-order concurrent multi-texture loads must preserve model texture index order.
  assert.equal(typeof loadIndexedTextures,'function');
  {
    const first=deferred(), second=deferred();
    const bound=new Map();
    let seq=0;
    const orderGl={...gl,createTexture:()=>({id:++seq}),deleteTexture:()=>{},bindTexture:()=>{},pixelStorei:()=>{},texImage2D:()=>{},texParameteri:()=>{},texParameterf:()=>{},generateMipmap:()=>{},getExtension:()=>null,getParameter:()=>4096,getError:()=>0,isContextLost:()=>false};
    global.fetch=(url)=>String(url).endsWith('a.png')?first.promise:second.promise;
    const prevImage=global.Image;
    const secondBound=deferred();
    // decodeImage uses Image.onload for each blob URL, including concurrent decodes.
    global.Image=class {
      constructor(){this.naturalWidth=64;this.naturalHeight=64;}
      set src(url){if(url)queueMicrotask(()=>this.onload?.());}
    };
    try {
      const pending=loadIndexedTextures(orderGl,'/root/',['a.png','b.png'],signal,{
        onBind:(index,tex)=>{bound.set(index,tex);if(index===1)secondBound.resolve();},
      });
      // Resolve index 1 (b.png) BEFORE index 0 (a.png).
      second.resolve({ok:true,status:200,blob:async()=>new Blob([new Uint8Array([1])])});
      await Promise.race([secondBound.promise,pending]);
      assert.deepEqual([...bound.keys()],[1]);
      first.resolve({ok:true,status:200,blob:async()=>new Blob([new Uint8Array([2])])});
      const textures=await pending;
      assert.equal(textures.length,2);
      assert.equal(textures[0],bound.get(0));
      assert.equal(textures[1],bound.get(1));
      assert.equal(textures[0].id,2,'textures[0] must stay at model index 0 even when index 1 finishes first');
      assert.equal(textures[1].id,1,'textures[1] must stay at model index 1 even when index 1 finishes first');
    } finally { global.Image=prevImage; }
    checks++;
  }
  // Optional, same-origin, single-atlas path. Lookups must never fetch a
  // second copy of the large texture just to check the browser cache.
  {
    const site='https://example.invalid', root=site+'/model/', file='textures/a.png';
    const hint={source:file,file:'preview-0123456789abcdef.webp',full:'full-fedcba9876543210.webp'};
    const previousLocation=global.location, previousImage=global.Image;
    global.location=new URL(site);
    global.Image=class{ set src(url){ if (url) queueMicrotask(()=>this.onload?.()); } };
    try {
      const options={texturePreview:hint};
      assert.deepEqual(texturePlan(root,[file],options),hint);
      for (const [where,files,attrs] of [
        [site+'@elsewhere.invalid/model/',[file],options], [root,[file,file],options],
        [root,['other.png'],options], [root,[file],{...options,captureAllowed:true}],
        [root,[file],{texturePreview:{...hint,file:'../preview-0123456789abcdef.webp'}}],
        [root,[file],{texturePreview:{...hint,full:'https://elsewhere.invalid/f.webp'}}],
        [root,[file],{}],
      ]) assert.equal(texturePlan(where,files,attrs),null);
      checks++;
      const paths=[];
      let hit=null, broken=false;
      global.fetch=async(url,init)=>{
        if (url instanceof Request) {
          assert.equal(url.cache,'only-if-cached');
          assert.equal(url.mode,'same-origin');
          assert.equal(url.credentials,'omit');
          assert([root+hint.full,root+file].includes(url.url));
          return url.url===hit?new Response('cached'):new Response(null,{status:504});
        }
        paths.push(url);
        assert.equal(init.credentials,'omit');
        if (url!==root+file) {
          assert.equal(init.mode,'same-origin');
          assert.equal(init.redirect,'error');
          if(broken)return new Response(null,{status:404});
        }
        return new Response('texture');
      };
      assert.equal((await firstTexture(root,file,hint,signal)).preview,true);
      assert.deepEqual(paths,[root+hint.file]);checks++;
      await fullTexture(root,hint,signal);
      assert.deepEqual(paths.splice(0),[root+hint.file,root+hint.full]);checks++;
      for (hit of [root+hint.full,root+file]) {
        assert.equal((await firstTexture(root,file,hint,signal)).preview,false);
        assert.deepEqual(paths,[]);checks++;
      }
      hit=null;broken=true;
      assert.equal((await firstTexture(root,file,hint,signal)).preview,false);
      assert.deepEqual(paths.splice(0),[root+hint.file,root+file]);checks++;
      await fullTexture(root,hint,signal);
      assert.deepEqual(paths.splice(0),[root+hint.full,root+file]);checks++;
      const ac=new AbortController();
      global.fetch=async()=>{ac.abort();throw new Error('cancelled');};
      await assert.rejects(firstTexture(root,file,hint,ac.signal),err=>err.name==='AbortError');
      assert.equal(timers.size,0);checks++;
    } finally {
      global.Image=previousImage;
      if(previousLocation===undefined)delete global.location;
      else global.location=previousLocation;
    }
  }
  // Shader validation must verify every populated shader set, not just _shaderSets[0].
  assert.equal(typeof allShaderProgramsReady,'function');
  assert.equal(allShaderProgramsReady({_isShaderLoaded:true,_shaderSets:[{shaderProgram:{}},{shaderProgram:{}}]}),true);
  assert.equal(allShaderProgramsReady({_isShaderLoaded:true,_shaderSets:[{shaderProgram:{}},{shaderProgram:0}]}),false);
  assert.equal(allShaderProgramsReady({_isShaderLoaded:true,_shaderSets:[]}),false);
  assert.equal(allShaderProgramsReady({_isShaderLoaded:false,_shaderSets:[{shaderProgram:{}}]}),false);
  // Cubism Web 5 R5 allocates 251 slots, populates 0..247 (11 core + 79*3 blend sets), and leaves 248..250 undefined.
  const sdkSets=Array.from({length:251},(_,i)=>i<248?{shaderProgram:{id:i}}:{});
  const blendMap=new Map();for(let base=11;base<248;base+=3)blendMap.set('b'+base,base);
  assert.equal(allShaderProgramsReady({_isShaderLoaded:true,_shaderSets:sdkSets,_blendShaderSetMap:blendMap}),true);
  const brokenCore=sdkSets.map((entry,i)=>i===4?{shaderProgram:null}:entry);
  assert.equal(allShaderProgramsReady({_isShaderLoaded:true,_shaderSets:brokenCore,_blendShaderSetMap:blendMap}),false);
  const brokenBlend=sdkSets.map((entry,i)=>i===120?{shaderProgram:null}:entry);
  assert.equal(allShaderProgramsReady({_isShaderLoaded:true,_shaderSets:brokenBlend,_blendShaderSetMap:blendMap}),false);
  assert.equal(allShaderProgramsReady({_isShaderLoaded:true,_shaderSets:sdkSets,_blendShaderSetMap:new Map()}),false);
  checks++;
  complete=true;
  console.log(JSON.stringify({complete:true,checks,resourceOnly:true,realRenderingTested:false}));
 }finally{Object.assign(global,original);}
})().catch(error=>{console.error(error);process.exitCode=1;});
