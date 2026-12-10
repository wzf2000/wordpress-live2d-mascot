/* GPL-2.0-or-later with the additional permission in LICENSE. */
(() => {
  'use strict';
  const root = document.querySelector('.wzf-mascot-admin');
  if (!root) return;
  // Inventory options affect only a read-only scan, not saved settings.
  const inventoryAction = form => [...form.elements].find(field => field.type === 'hidden' &&
    ['mascot_inventory', 'mascot_inventory_export'].includes(field.name) && field.value === '1')?.name;
  const forms = [...root.querySelectorAll('form[method="post"]')].filter(form => !inventoryAction(form));
  const snapshots = new Map();
  const snapshot = (form) => JSON.stringify([...form.elements].filter((field) =>
    field.name && !['hidden', 'submit', 'button'].includes(field.type),
  ).map((field) => [field.name, field.type === 'file'
    ? [...field.files].map((file) => [file.name, file.size, file.lastModified])
    : ['checkbox', 'radio'].includes(field.type) ? [field.checked, field.value] : field.value]));
  forms.forEach((form) => snapshots.set(form, snapshot(form)));
  const changed = (field) => field.dispatchEvent(new Event('change', {bubbles:true}));
  // Reorder greetings rows in DOM order so greetings[] submits in chosen order.
  root.querySelectorAll('.wzf-mascot-card .mascot-order-up, .wzf-mascot-card .mascot-order-down').forEach((button) => {
    if (typeof button?.closest !== 'function') return;
    button.addEventListener('click', () => {
      const row = button.closest('.mascot-greeting-row');
      const list = row?.parentElement;
      if (!row || !list) return;
      const up = button.classList.contains('mascot-order-up');
      if (up && row.previousElementSibling) list.insertBefore(row, row.previousElementSibling);
      else if (!up && row.nextElementSibling) list.insertBefore(row.nextElementSibling, row);
      else return;
      button.focus();
      const box = row.querySelector('input[type="checkbox"]');
      if (box) changed(box);
    });
  });
  root.querySelectorAll('.wzf-mascot-drafts').forEach((controls) => {
    const data=JSON.parse(controls.querySelector('.wzf-mascot-draft-data').textContent);
    const select=controls.querySelector('select'), form=controls.closest('form');
    const sourceArea=controls.querySelector('.wzf-mascot-draft-sources');
    const sources=()=>{
      sourceArea.replaceChildren();
      if(data[select.value]?.note){const note=document.createElement('p');note.textContent=data[select.value].note;sourceArea.append(note);}
      for(const item of data[select.value]?.sources || []) {
        const link=document.createElement('a');
        try { const url=new URL(item.url);if(url.protocol!=='https:')continue;link.href=url.href; }catch{continue;}
        link.textContent=item.title;link.target='_blank';link.rel='noopener noreferrer';
        const line=document.createElement('p');line.append(link);sourceArea.append(line);
      }
    };
    select.addEventListener('change',sources);sources();
    controls.querySelector('button').addEventListener('click',()=>{
      for(const [event,lines] of Object.entries(data[select.value]?.lines || {})) {
        const text=form.elements.namedItem('dialogue['+event+'][lines]');
        if(!text || text.value.trim() || !lines.length)continue;
        text.value=lines.join('\n');changed(text);
        const enabled=form.elements.namedItem('dialogue['+event+'][enabled]');
        if(enabled){enabled.checked=true;changed(enabled);}
      }
      // The existing unsaved-change snapshot observes these edits; submission remains explicit.
      controls.querySelector('.wzf-mascot-draft-status').textContent=controls.dataset.filledMessage || '';
    });
  });
  root.querySelectorAll('.wzf-mascot-fill-presets').forEach(button=>button.addEventListener('click',()=>{
    const form=button.closest('form'),drafts=JSON.parse(button.dataset.drafts);
    let next=0;
    for(let index=0;index<8 && next<drafts.length;index++) {
      const field=key=>form.elements.namedItem('presets['+index+']['+key+']');
      if(['name','motion','expression','line'].some(key=>field(key)?.value.trim()))continue;
      const draft=drafts[next++];
      for(const key of ['name','line','motion']){const input=field(key);if(input && (key!=='motion' || [...input.options].some(option=>option.value===draft[key]))){input.value=draft[key];changed(input);}}
      field('name')?.closest('details')?.setAttribute('open','');
    }
  }));
  // Preview is a separate POST and document, never a submission of the dirty form.
  let previewDialog=null, previewRequest=null, previewSequence=0, previewTimer=null, previewOpener=null;
  const closePreview=()=>{previewSequence++;clearTimeout(previewTimer);previewTimer=null;previewRequest?.abort();previewRequest=null;
    previewDialog?.querySelector('iframe')?.contentWindow?.postMessage({type:'wzf-mascot-preview-stop'},location.origin);
    previewDialog?.remove();previewDialog=null;};
  // Side-by-side live character preview inside Character settings.
  let inlinePreview=null;
  const stopInlinePreview=()=>{
    if(!inlinePreview)return;
    inlinePreview.sequence++;
    clearTimeout(inlinePreview.timer);inlinePreview.timer=null;
    inlinePreview.request?.abort();inlinePreview.request=null;
    clearTimeout(inlinePreview.uploadTimer);inlinePreview.uploadTimer=null;
    inlinePreview.uploadController?.abort();inlinePreview.uploadController=null;
    inlinePreview.uploading=false;
    inlinePreview.frame?.contentWindow?.postMessage({type:'wzf-mascot-preview-stop'},location.origin);
    inlinePreview.stage.replaceChildren();inlinePreview.stage.hidden=true;
    inlinePreview.placeholder.hidden=false;inlinePreview.frame=null;
  };
  const collectCharacterDraft=(form)=>{
    const numOrEmpty=(name)=>{const v=form.elements.namedItem(name)?.value??'';return v===''?'':Number(v);};
    const draft={
      size:Number(form.elements.namedItem('size')?.value||180),
      offset:Number(form.elements.namedItem('offset')?.value||0),
      idle:form.elements.namedItem('idle')?.value||'',
      welcome:form.elements.namedItem('welcome')?.value||'',
      greetings:[...form.querySelectorAll('input[name="greetings[]"]:checked')].map(el=>el.value),
      webgl2:!!form.elements.namedItem('webgl2')?.checked,
    };
    const rs=numOrEmpty('render_scale'), rx=numOrEmpty('render_x'), ry=numOrEmpty('render_y');
    if(rs!==''&&Number.isFinite(rs))draft.renderScale=rs;else draft.renderScale='';
    if(rx!==''&&Number.isFinite(rx))draft.renderX=rx;else draft.renderX='';
    if(ry!==''&&Number.isFinite(ry))draft.renderY=ry;else draft.renderY='';
    return draft;
  };
  const syncLiveVersion=(version)=>{
    if(typeof version!=='string'||!/^[0-9a-f]{64}$/.test(version))return;
    root.querySelectorAll('.wzf-mascot-card input[name="version"]').forEach(input=>{input.value=version;});
  };
  const updateCharacterThumbnails=(characterId, url, altText)=>{
    if(!characterId||!url)return;
    root.querySelectorAll('.wzf-mascot-card [data-mascot-thumb-for]').forEach(el=>{
      if(el.dataset.mascotThumbFor!==characterId)return;
      if(el.tagName==='IMG'){el.src=url;return;}
      const img=document.createElement('img');
      img.className='wzf-mascot-admin-thumbnail';
      img.dataset.mascotThumbFor=characterId;
      img.src=url;img.alt=altText||'';img.loading='lazy';img.width=64;img.height=64;
      el.replaceWith(img);
    });
  };
  root.querySelectorAll('.wzf-mascot-card .mascot-editor-preview').forEach(aside=>{
    if(typeof aside?.closest!=='function')return;
    const layout=aside.closest('.mascot-editor-layout');
    const form=layout?.querySelector('form.mascot-editor-form');
    const startBtn=aside.querySelector('.mascot-live-preview-start');
    const placeholder=aside.querySelector('.mascot-preview-placeholder');
    const status=aside.querySelector('.mascot-preview-status');
    const stage=aside.querySelector('.mascot-preview-stage');
    if(!form||!startBtn||!placeholder||!status||!stage)return;
    const state={aside,form,startBtn,placeholder,status,stage,frame:null,request:null,timer:null,sequence:0,uploading:false,uploadController:null,uploadTimer:null};
    inlinePreview=state;
    const launch=async(loadingText)=>{
      closePreview();
      state.sequence++;
      clearTimeout(state.timer);state.timer=null;
      state.request?.abort();state.request=null;
      state.frame?.contentWindow?.postMessage({type:'wzf-mascot-preview-stop'},location.origin);
      state.frame=null;
      const sequence=state.sequence;
      const controller=new AbortController();
      state.request=controller;
      state.timer=setTimeout(()=>controller.abort(),15000);
      status.textContent=loadingText||startBtn.dataset.loading||'';
      try{
        const response=await fetch(startBtn.dataset.endpoint,{method:'POST',credentials:'same-origin',signal:controller.signal,body:new URLSearchParams({
          action:'wzf_mascot_interaction_preview',
          _wpnonce:startBtn.dataset.nonce,
          character:form.elements.namedItem('character').value,
          version:form.elements.namedItem('version').value,
          draft:JSON.stringify({character:collectCharacterDraft(form)}),
        })});
        if(!response.ok){const error=await response.json().catch(()=>null);throw Object.assign(Error('preview'),{safeMessage:typeof error?.data?.message==='string'?error.data.message:startBtn.dataset.failed});}
        const html=await response.text();
        if(sequence!==state.sequence)return;
        const frame=document.createElement('iframe');
        frame.className='mascot-preview-frame';
        frame.title=startBtn.dataset.title||'Live model preview';
        frame.setAttribute('sandbox','allow-scripts allow-same-origin allow-popups');
        frame.srcdoc=html;
        stage.replaceChildren(frame);
        stage.hidden=false;placeholder.hidden=true;status.textContent='';
        state.frame=frame;
      }catch(error){
        if(sequence===state.sequence){
          stage.replaceChildren();stage.hidden=true;placeholder.hidden=false;state.frame=null;
          status.textContent=error.safeMessage||startBtn.dataset.failed||'';
        }
      }finally{
        if(sequence===state.sequence){clearTimeout(state.timer);state.timer=null;state.request=null;}
      }
    };
    startBtn.addEventListener('click',()=>launch(startBtn.dataset.loading));
    const liveFields=new Set(['size','offset','render_scale','render_x','render_y','idle','welcome','greetings[]']);
    const syncOrRebuild=(event)=>{
      if(!state.frame)return;
      const name=event.target?.name;
      if(name==='webgl2'){launch(startBtn.dataset.rebuilding);return;}
      if(!liveFields.has(name))return;
      const draft=collectCharacterDraft(form);
      const options={size:draft.size,offset:draft.offset,idle:draft.idle,welcome:draft.welcome||null,greetings:draft.greetings};
      options.renderScale=draft.renderScale===''?1:draft.renderScale;
      options.renderX=draft.renderX===''?0:draft.renderX;
      options.renderY=draft.renderY===''?0:draft.renderY;
      state.frame.contentWindow?.postMessage({type:'mascot-preview-update',options},location.origin);
    };
    form.addEventListener('input',syncOrRebuild);
    form.addEventListener('change',syncOrRebuild);
  });
  root.querySelectorAll('.wzf-mascot-preview-draft').forEach(button=>button.addEventListener('click',async()=>{
    closePreview();stopInlinePreview();const form=button.closest('form'),draft={};
    if(form.elements.namedItem('action')?.value==='wzf_mascot_interaction'){
      draft.dialogue={};
      for(const event of ['welcome','click','morning','afternoon','evening','return','idle']){
        const get=key=>form.elements.namedItem('dialogue['+event+']['+key+']');
        draft.dialogue[event]={enabled:!!get('enabled')?.checked,cooldown:Number(get('cooldown')?.value),lines:(get('lines')?.value||'').split(/\r\n|\r|\n/)};
        if(event==='idle'){const motions=form.elements.namedItem('dialogue[idle][motions][]');if(motions)draft.dialogue[event].motions=[...motions.selectedOptions].map(option=>option.value);}
      }
    }else{
      draft.presets=[];
      for(let index=0;index<8;index++){const row={};for(const key of ['id','name','motion','expression','line'])row[key]=form.elements.namedItem('presets['+index+']['+key+']')?.value||'';draft.presets.push(row);}
    }
    const dialog=document.createElement('dialog'),title=document.createElement('h2'),close=document.createElement('button'),frame=document.createElement('iframe'),state=document.createElement('p');
    dialog.className='wzf-mascot-preview-dialog';state.textContent=button.dataset.loading;title.textContent=button.dataset.title;title.id='wzf-mascot-preview-title';dialog.setAttribute('aria-labelledby',title.id);close.type='button';close.className='button';close.textContent=button.dataset.close;frame.title=button.dataset.title;frame.setAttribute('sandbox','allow-scripts allow-same-origin allow-popups');state.setAttribute('role','status');
    close.onclick=()=>{closePreview();button.focus();};dialog.addEventListener('cancel',event=>{event.preventDefault();close.onclick();});dialog.append(title,close,state,frame);root.append(dialog);previewDialog=dialog;previewOpener=button;dialog.showModal();close.focus();
    const sequence=previewSequence,controller=new AbortController();previewRequest=controller;previewTimer=setTimeout(()=>controller.abort(),15000);
    try{const response=await fetch(button.dataset.endpoint,{method:'POST',credentials:'same-origin',signal:controller.signal,body:new URLSearchParams({action:'wzf_mascot_interaction_preview',_wpnonce:button.dataset.nonce,character:form.elements.namedItem('character').value,version:form.elements.namedItem('version').value,draft:JSON.stringify(draft)})});
      if(!response.ok){const error=await response.json().catch(()=>null);throw Object.assign(Error('preview'),{safeMessage:typeof error?.data?.message==='string'?error.data.message:button.dataset.failed});}const html=await response.text();if(sequence!==previewSequence)return;state.textContent='';frame.srcdoc=html;
    }catch(error){if(sequence===previewSequence)state.textContent=error.safeMessage||button.dataset.failed;}
    finally{if(sequence===previewSequence){clearTimeout(previewTimer);previewTimer=null;previewRequest=null;}}
  }));
  window.addEventListener('message',async event=>{
    if(event.origin===location.origin&&event.source===previewDialog?.querySelector('iframe')?.contentWindow&&event.data?.type==='wzf-mascot-preview-close'){const button=previewOpener;closePreview();button?.focus();return;}
    if(!inlinePreview?.frame||event.source!==inlinePreview.frame.contentWindow||event.origin!==location.origin)return;
    if(event.data?.type==='wzf-mascot-preview-close'){stopInlinePreview();inlinePreview.startBtn.focus();return;}
    if(event.data?.type==='mascot-preview-snapshot'&&event.data.blob instanceof Blob){
      if(inlinePreview.uploading)return;
      const {form,startBtn,status}=inlinePreview;
      const frame=inlinePreview.frame;
      const controller=new AbortController();
      inlinePreview.uploading=true;
      inlinePreview.uploadController=controller;
      inlinePreview.uploadTimer=setTimeout(()=>controller.abort(),15000);
      status.textContent=startBtn.dataset.uploading||'';
      let doneNotice='';
      try{
        const fd=new FormData();
        fd.append('action','wzf_mascot_thumbnail');
        fd.append('_wpnonce',startBtn.dataset.thumbnailNonce);
        fd.append('character',form.elements.namedItem('character').value);
        fd.append('version',form.elements.namedItem('version').value);
        fd.append('operation','upload');
        fd.append('rights','1');
        fd.append('response','json');
        fd.append('thumbnail',event.data.blob,'snapshot.png');
        const response=await fetch(startBtn.dataset.thumbnailEndpoint,{method:'POST',credentials:'same-origin',signal:controller.signal,body:fd});
        const payload=await response.json().catch(()=>null);
        if(!response.ok||!payload?.success||!payload?.data?.version){
          throw Error(typeof payload?.data?.message==='string'?payload.data.message:(startBtn.dataset.uploadFailed||''));
        }
        syncLiveVersion(payload.data.version);
        updateCharacterThumbnails(startBtn.dataset.character||form.elements.namedItem('character').value,payload.data.thumbnailUrl,startBtn.dataset.thumbAlt);
        doneNotice=payload.data.notice||'';
        status.textContent=doneNotice;
      }catch(error){
        doneNotice=error.name==='AbortError'?(startBtn.dataset.uploadFailed||''):(error.message||startBtn.dataset.uploadFailed||'');
        status.textContent=doneNotice;
      }finally{
        clearTimeout(inlinePreview.uploadTimer);inlinePreview.uploadTimer=null;
        inlinePreview.uploadController=null;
        inlinePreview.uploading=false;
        if(inlinePreview.frame===frame)frame?.contentWindow?.postMessage({type:'mascot-preview-snapshot-done',notice:doneNotice},location.origin);
      }
    }
  });
  window.addEventListener('pagehide',()=>{closePreview();stopInlinePreview();});
  document.addEventListener?.('visibilitychange',()=>{if(document.hidden){closePreview();stopInlinePreview();}});
  let submitting = false;
  const dirty = (except) => forms.some((form) => form !== except && snapshot(form) !== snapshots.get(form));
  const message = root.dataset.unsavedMessage || 'You have unsaved changes. Leave this page?';
  // Submitting one valid form saves only that form. A second dirty form must
  // still prompt; cancelling preserves both its inputs and the upload selection.
  root.querySelectorAll('form').forEach((form) => form.addEventListener('submit', (event) => {
    if (dirty(form) && !window.confirm(message)) { event.preventDefault(); return; }
    // JSON downloads keep this page open, so retain warnings for resource edits.
    submitting = inventoryAction(form) !== 'mascot_inventory_export';
  }));
  window.addEventListener('beforeunload', (event) => {
    if (submitting || !dirty()) return;
    event.preventDefault();
    event.returnValue = '';
  });
})();
