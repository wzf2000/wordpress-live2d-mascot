// Site integration, 2026-09-14. Framework imports retain the Live2D Open Software License.
import { CubismFramework } from './framework/live2dcubismframework';
import { CubismUserModel } from './framework/model/cubismusermodel';
import { CubismModelSettingJson } from './framework/cubismmodelsettingjson';
import { CubismMatrix44 } from './framework/math/cubismmatrix44';
import { CubismEyeBlink } from './framework/effect/cubismeyeblink';
import { BreathParameterData, CubismBreath } from './framework/effect/cubismbreath';
import { CubismShaderManager_WebGL } from './framework/rendering/cubismshader_webgl';
import { ACubismMotion } from './framework/motion/acubismmotion';
import { CubismExpressionMotionManager } from './framework/motion/cubismexpressionmotionmanager';

const shaderSourceCache = new Map<string, string>();

import {
  bytes,
  resource,
  jsonResource,
  texturePlan,
  firstTexture,
  fullTexture,
  uploadTexture,
  type TexturePreview,
  loadIndexedTextures,
  allShaderProgramsReady,
  bounded,
  cancelled,
  checkSignal,
  ResourceError,
} from './resources';

// Fixed SDK queue removal splices while iterating. Drain until all entries are gone.
// Cached motions use autoDelete:false, so releasing entries never owns their assets.
function stopQueue(manager: any) {
  while (manager.getCubismMotionQueueEntries().length) manager.stopAllMotions();
}

class Mascot extends CubismUserModel {
  stage = 'webgl';
  phase(stage: string) {
    this.stage = stage;
    if (typeof this.options.onDiagnosticStage === 'function') this.options.onDiagnosticStage(stage);
  }
  trace(category: string, operation: string, ordinal?: number) {
    try { return this.options.onDiagnosticResource?.(category, operation, ordinal); }
    catch { return undefined; }
  }
  catalog: any;
  options: any;
  idle: string;
  settings: any;
  root: string;
  shaderRoot: string;
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext;
  stopped = true;
  disposed = false;
  frame: number | null = null;
  time = 0;
  frames = 0;
  lastMotion = '';
  lastExpression = '';
  activeMotion = 'haru_g_idle';
  motionElapsed = 0;
  completedMotion = '';
  motionPlays = 0;
  renderTotal = 0;
  renderMax = 0;
  motions = new Map<string, any>();
  expressions = new Map<string, any>();
  pending = new Map<string, Promise<any>>();
  textures: WebGLTexture[] = [];
  private upgrade: TexturePreview | null = null;
  private transfer: AbortController | null = null;
  private nextImage: HTMLImageElement | null = null;
  private quality: 'preview' | 'full' | 'degraded' = 'full';
  abort = new AbortController();
  sequences = { motion: 0, expression: 0 };
  captureRequest: any = null;
  gazeParameters = new Map<string, number>();
  hitAreas: { name: string; drawable: any }[] = [];
  gazeTarget = { x: 0, y: 0 };
  gazeCurrent = { x: 0, y: 0 };
  private mvpMatrix = new CubismMatrix44();
  private breath: CubismBreath | null = null;
  private shaderInFlight = false;
  private eyeBlinkParamIds = new Set<string>();
  private motionHasEyeBlink = new Map<string, boolean>();
  private motionLookup = new Map<string, { group: string; index: number }>();
  setTransform(renderScale?: number | null, renderX?: number | null, renderY?: number | null) {
    if (this.disposed) return;
    const scale =
      renderScale === null
        ? 1
        : typeof renderScale === 'number' && Number.isFinite(renderScale) && renderScale > 0
          ? renderScale
          : typeof this.options.renderScale === 'number' &&
              Number.isFinite(this.options.renderScale) &&
              this.options.renderScale > 0
            ? this.options.renderScale
            : 1;
    const x =
      renderX === null
        ? 0
        : typeof renderX === 'number' && Number.isFinite(renderX)
          ? renderX
          : typeof this.options.renderX === 'number' && Number.isFinite(this.options.renderX)
            ? this.options.renderX
            : 0;
    const y =
      renderY === null
        ? 0
        : typeof renderY === 'number' && Number.isFinite(renderY)
          ? renderY
          : typeof this.options.renderY === 'number' && Number.isFinite(this.options.renderY)
            ? this.options.renderY
            : 0;
    this.options.renderScale = scale;
    this.options.renderX = x;
    this.options.renderY = y;
    this._modelMatrix.loadIdentity();
    this._modelMatrix.setHeight(2 * scale);
    this._modelMatrix.setPosition(x, y);
  }
  resize(width: number, height: number) {
    if (
      this.disposed ||
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 1 ||
      height < 1
    )
      return;
    if (this.canvas.width === width && this.canvas.height === height) return;
    this.canvas.width = width;
    this.canvas.height = height;
    if (!this.isInitialized() || this.gl.isContextLost()) return;
    const renderer = this.getRenderer() as any;
    if (renderer && Array.isArray(renderer._modelRenderTargets) && renderer._modelRenderTargets.length) {
      this.createRenderer(width, height);
      const rebuilt = this.getRenderer();
      rebuilt.startUp(this.gl);
      rebuilt.setIsPremultipliedAlpha(true);
      this.textures.forEach((texture, index) => {
        if (texture) rebuilt.bindTexture(index, texture);
      });
    }
  }
  capabilities() {
    return { gazeParameters: [...this.gazeParameters.keys()], hitAreas: this.hitAreas.map((area) => area.name) };
  }
  setGaze(x: number, y: number) {
    if (this.disposed || this.stopped || !Number.isFinite(x) || !Number.isFinite(y)) return this.resetGaze();
    this.gazeTarget = { x: Math.max(-1, Math.min(1,x)), y: Math.max(-1, Math.min(1,y)) };
  }
  resetGaze() {
    this.gazeTarget = {x:0,y:0}; this.gazeCurrent = {x:0,y:0};
  }
  hitAreaAt(clientX: number, clientY: number) {
    if (this.disposed || this.stopped || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
    const box=this.canvas.getBoundingClientRect();
    if (!box.width || !box.height || clientX<box.left || clientX>box.right || clientY<box.top || clientY>box.bottom) return null;
    const x=((clientX-box.left)/box.width*2-1)/((this.canvas.height/this.canvas.width)*0.92);
    const y=(1-(clientY-box.top)/box.height*2)/0.92;
    return this.hitAreas.find((area) => this.isHit(area.drawable,x,y))?.name || null;
  }
  applyGaze(dt: number) {
    const factor=1-Math.exp(-dt*7);
    this.gazeCurrent.x += (this.gazeTarget.x-this.gazeCurrent.x)*factor;
    this.gazeCurrent.y += (this.gazeTarget.y-this.gazeCurrent.y)*factor;
    const x=this.gazeCurrent.x,y=this.gazeCurrent.y;
    const values: Record<string,number>={ParamAngleX:x*6,ParamAngleY:y*5,ParamAngleZ:x*y*2,ParamBodyAngleX:x*2,ParamEyeBallX:x*0.18,ParamEyeBallY:y*0.18};
    for (const [name,index] of this.gazeParameters) this.getModel().addParameterValueByIndex(index,values[name]);
  }
  constructor(canvas: HTMLCanvasElement, root: string, shaderRoot: string, options: any = {}) {
    super();
    this.options = options;
    this.idle = options.idle || 'haru_g_idle';
    this.activeMotion = this.idle;
    this.canvas = canvas;
    this.root = root;
    this.shaderRoot = shaderRoot;
    this.gl = (canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: true,
      preserveDrawingBuffer: false,
    }) ||
      canvas.getContext('webgl', {
        alpha: true,
        premultipliedAlpha: true,
        antialias: true,
        preserveDrawingBuffer: false,
      })) as WebGLRenderingContext;
    if (!this.gl) throw new ResourceError('webgl', "This browser does not support WebGL; the mascot cannot be displayed.", 'webgl');
    if (
      options.webgl2 &&
      (typeof WebGL2RenderingContext === 'undefined' ||
        !(this.gl instanceof WebGL2RenderingContext))
    )
      throw new ResourceError('webgl', "This character requires WebGL 2. Choose another character or browser.", 'webgl');
  }
  private async startupBytes(category: string, file: string) {
    try {
      return await bytes(this.root + file, this.abort.signal, this.trace(category, 'download'));
    } catch (error) {
      // Parallel requests share a phase, but a failed transfer owns its category.
      if (error instanceof ResourceError && error.category === 'resource') error.category = category;
      throw error;
    }
  }
  async init() {
    const signal = this.abort.signal;
    this.phase('model');
    const [raw, cat] = await Promise.all([
      this.startupBytes('model', this.options.file || 'Haru.model3.json'),
      this.startupBytes('catalog', 'catalog.json'),
    ]);
    checkSignal(signal);
    const json = jsonResource(raw);
    const refs = json?.FileReferences;
    if (
      !refs ||
      typeof refs.Moc !== 'string' ||
      !Array.isArray(refs.Textures) ||
      !refs.Textures.length ||
      refs.Textures.some((file: any) => typeof file !== 'string' || !file)
    ) {
      throw new ResourceError('invalid', "Character model configuration is invalid. Choose another character.");
    }
    this.settings = new CubismModelSettingJson(raw, raw.byteLength);
    this.phase('catalog');
    this.catalog = jsonResource(cat);
    if (
      !this.catalog ||
      !['motions', 'expressions'].every(
        (key) =>
          Array.isArray(this.catalog[key]) &&
          this.catalog[key].every(
            (entry: any) => entry && typeof entry.id === 'string' && typeof entry.file === 'string',
          ),
      )
    ) {
      throw new ResourceError('invalid', "Character motion catalog is invalid. Choose another character.");
    }
    this.phase('moc');
    // Overlap the single atlas with MOC. For multi-atlas models preserve the
    // original parallel batch so they never queue behind the first texture.
    const plan = texturePlan(this.root, refs.Textures, this.options);
    const [physics, pose, first, moc] = await Promise.all([
      refs.Physics ? this.startupBytes('physics', refs.Physics) : undefined,
      refs.Pose ? this.startupBytes('pose', refs.Pose) : undefined,
      refs.Textures.length === 1 ? firstTexture(this.root, refs.Textures[0], plan, signal,
        (kind, stage, ordinal) => this.trace(kind, stage, ordinal)).catch(error => {
          if (error instanceof ResourceError && error.category === 'resource') error.category = 'texture';
          throw error;
        }) : undefined,
      this.startupBytes('moc', refs.Moc),
    ]);
    checkSignal(signal);
    this.loadModel(moc, true);
    if (!this.getModel()) throw new Error("Model validation failed");
    const model=this.getModel();
    const gazeIds=new Set(['ParamAngleX','ParamAngleY','ParamAngleZ','ParamBodyAngleX','ParamEyeBallX','ParamEyeBallY']);
    const actualParams=new Map<string, any>();
    // getParameterIndex can manufacture virtual indices. Enumerate actual parameters only.
    for (let index=0; index<model.getParameterCount(); index++) {
      const handle=model.getParameterId(index);
      const name=handle.getString();
      actualParams.set(name,handle);
      if (gazeIds.has(name)) this.gazeParameters.set(name,index);
    }
    const breathSpecs: [string, number, number, number, number][] = [
      ['ParamBreath', 0.5, 0.5, 3.2345, 0.5],
      ['ParamAngleX', 0.0, 1.5, 6.5345, 0.35],
      ['ParamAngleY', 0.0, 1.2, 3.5345, 0.35],
      ['ParamBodyAngleX', 0.0, 0.8, 15.5345, 0.35],
    ];
    const breathParams: BreathParameterData[] = [];
    for (const [name, offset, peak, cycle, weight] of breathSpecs) {
      const handle = actualParams.get(name);
      if (handle) breathParams.push(new BreathParameterData(handle, offset, peak, cycle, weight));
    }
    if (breathParams.length) {
      this.breath = CubismBreath.create();
      this.breath.setParameters(breathParams);
    }
    for (let index=0; index<this.settings.getEyeBlinkParameterCount(); index++) {
      const idHandle = this.settings.getEyeBlinkParameterId(index);
      if (idHandle) this.eyeBlinkParamIds.add(idHandle.getString());
    }
    if (refs.Motions && typeof refs.Motions === 'object') {
      for (const [group, items] of Object.entries(refs.Motions)) {
        if (!Array.isArray(items)) continue;
        items.forEach((item: any, index: number) => {
          if (item && typeof item.File === 'string' && !this.motionLookup.has(item.File)) {
            this.motionLookup.set(item.File, { group, index });
          }
        });
      }
    }
    for (let index=0; index<this.settings.getHitAreasCount(); index++) {
      const name=this.settings.getHitAreaName(index),drawable=this.settings.getHitAreaId(index);
      const drawableIndex=model.getDrawableIndex(drawable);
      if (typeof name==='string' && name && drawableIndex>=0 && model.getDrawableVertexCount(drawableIndex)>0 && !this.hitAreas.some((area)=>area.name===name)) this.hitAreas.push({name,drawable});
    }
    for (const [category, fn, b] of [
      ['physics', 'loadPhysics', physics],
      ['pose', 'loadPose', pose],
    ] as const) {
      if (!b) continue;
      this.phase(category);
      jsonResource(b);
      this[fn](b, b.byteLength);
    }
    this._eyeBlink = CubismEyeBlink.create(this.settings);
    this._modelMatrix.setHeight(2 * (this.options.renderScale || 1));
    this._modelMatrix.setPosition(this.options.renderX || 0, this.options.renderY || 0);
    this.createRenderer(this.canvas.width, this.canvas.height);
    const renderer = this.getRenderer();
    renderer.startUp(this.gl);
    renderer.setIsPremultipliedAlpha(true);
    this.phase('texture');
    await loadIndexedTextures(this.gl, this.root, json.FileReferences.Textures, signal, {
      first: first?.image,
      trace: (kind, stage, ordinal) => this.trace(kind, stage, ordinal),
      onBind: (index, t) => renderer.bindTexture(index, t),
      target: this.textures,
    });
    checkSignal(signal);
    if (first?.preview && plan) {
      this.upgrade = plan;
      this.quality = 'preview';
    }
    this.phase('shader');
    const shaderManager = CubismShaderManager_WebGL.getInstance();
    let shader = shaderManager.getShader(this.gl);
    const shaderReady =
      !!shader &&
      allShaderProgramsReady(shader) &&
      (shader as any)._shaderPath === this.shaderRoot &&
      !this.gl.isContextLost();
    if (shaderReady) {
      this.trace('shader', 'reuse')?.finish();
    } else {
      const configuredPath = (shader as any)?._shaderPath;
      const defaultPath = (shader as any)?._defaultShaderPath;
      const stalePath =
        !!configuredPath &&
        configuredPath !== this.shaderRoot &&
        configuredPath !== defaultPath;
      if (
        !shader ||
        this.gl.isContextLost() ||
        (!shader._isShaderLoaded && !shader._isShaderLoading && shader._shaderSets.length) ||
        stalePath
      ) {
        CubismShaderManager_WebGL.deleteInstance();
        const freshManager = CubismShaderManager_WebGL.getInstance();
        freshManager.setGlContext(this.gl);
        shader = freshManager.getShader(this.gl);
      }
      shader.setShaderPath(this.shaderRoot);
      // Fixed SDK Web 5 R5 integration: intercept its private loader and register hooks
      // so cancellation or compile errors fail immediately instead of spinning until timeout.
      let shaderError: unknown;
      (shader as any).loadShader = async (url: string) => {
        const cachedSource = shaderSourceCache.get(url);
        if (cachedSource) {
          this.trace('shader', 'reuse')?.finish();
          return cachedSource;
        }
        try {
          const text = (await resource(url, signal, 'text', this.trace('shader', 'download'))) as string;
          if (typeof text === 'string' && text.length > 0) shaderSourceCache.set(url, text);
          return text;
        } catch (error) {
          shaderError = error;
          throw error;
        }
      };
      const proto = Object.getPrototypeOf(shader);
      const sdkLoadShaders = proto.loadShaders.bind(shader);
      const sdkRegisterShader = proto.registerShader.bind(shader);
      const sdkRegisterBlendShader = proto.registerBlendShader.bind(shader);
      (shader as any).loadShaders = async () => {
        await sdkLoadShaders();
        // The SDK catches individual fetch failures; restore rejection before registerShader.
        checkSignal(signal);
        if (shaderError) throw shaderError;
      };
      (shader as any).registerShader = () => {
        try {
          sdkRegisterShader();
        } catch (error) {
          shaderError = error;
          throw error;
        }
      };
      (shader as any).registerBlendShader = () => {
        try {
          sdkRegisterBlendShader();
        } catch (error) {
          shaderError = error;
          throw error;
        }
      };
      this.shaderInFlight = true;
      shader.generateShaders();
      // Only destroy() releases an interrupted compile. A late rejection after
      // cancellation must not delete the next character's shader manager.
      await bounded(async (waitSignal) => {
        while (!shader._isShaderLoaded) {
          checkSignal(waitSignal);
          if (shaderError) throw shaderError;
          if (!shader._isShaderLoading && !shader._isShaderLoaded) {
            throw new ResourceError('invalid', "The rendering program is invalid; this character cannot be displayed.");
          }
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      }, signal, 45000, this.trace('shader', 'runtime-wait'));
      checkSignal(signal);
      if (!allShaderProgramsReady(shader))
        throw new ResourceError('invalid', "The rendering program is invalid; this character cannot be displayed.");
      this.shaderInFlight = false;
    }
    this.phase('motion');
    await this.asset('motion', this.idle);
    checkSignal(signal);
    this.getModel().saveParameters();
    this.setInitialized(true);
    this.phase('ready');
  }
  async asset(type: string, id: string) {
    const list = type === 'motion' ? this.catalog.motions : this.catalog.expressions,
      entry = list.find((x: any) => x.id === id);
    if (!entry) throw Error("Unknown motion");
    const map = type === 'motion' ? this.motions : this.expressions;
    const key = type + ':' + id;
    if (map.has(id)) return map.get(id);
    if (!this.pending.has(key))
      this.pending.set(
        key,
        (async () => {
          const b = await bytes(this.root + entry.file, this.abort.signal, type === 'motion' ? this.trace('motion', 'download') : undefined);
          checkSignal(this.abort.signal);
          const parsed = jsonResource(b);
          const lookup = type === 'motion' ? this.motionLookup.get(entry.file) : undefined;
          const m =
            type === 'motion'
              ? this.loadMotion(
                  b,
                  b.byteLength,
                  id,
                  undefined,
                  undefined,
                  lookup ? this.settings : undefined,
                  lookup?.group,
                  lookup?.index,
                )
              : this.loadExpression(b, b.byteLength, id);
          if (!m) throw Error("Motion file unavailable");
          if (type === 'motion') {
            m.setLoop(id === this.idle);
            m.setEffectIds(
              Array.from({ length: this.settings.getEyeBlinkParameterCount() }, (_, i) =>
                this.settings.getEyeBlinkParameterId(i),
              ),
              [],
            );
            const curves = Array.isArray(parsed?.Curves) ? parsed.Curves : [];
            const hasBlinkCurve = curves.some(
              (curve: any) =>
                curve &&
                ((curve.Target === 'Model' && curve.Id === 'EyeBlink') ||
                  (curve.Target === 'Parameter' &&
                    typeof curve.Id === 'string' &&
                    this.eyeBlinkParamIds.has(curve.Id))),
            );
            this.motionHasEyeBlink.set(id, hasBlinkCurve);
            const modelFadeIn = lookup
              ? this.settings.getMotionFadeInTimeValue(lookup.group, lookup.index)
              : -1;
            const modelFadeOut = lookup
              ? this.settings.getMotionFadeOutTimeValue(lookup.group, lookup.index)
              : -1;
            const jsonFadeIn =
              typeof parsed?.Meta?.FadeInTime === 'number' && parsed.Meta.FadeInTime >= 0
                ? parsed.Meta.FadeInTime
                : -1;
            const jsonFadeOut =
              typeof parsed?.Meta?.FadeOutTime === 'number' && parsed.Meta.FadeOutTime >= 0
                ? parsed.Meta.FadeOutTime
                : -1;
            if (modelFadeIn < 0 && jsonFadeIn < 0) m.setFadeInTime(0.35);
            if (modelFadeOut < 0 && jsonFadeOut < 0) m.setFadeOutTime(0.35);
          }
          map.set(id, m);
          return m;
        })()
          .catch((error) => {
            if (error instanceof ResourceError) {
              error.category = type;
              throw error;
            }
            if (error?.name === 'AbortError') throw error;
            throw new ResourceError('invalid', "Motion or expression resources are invalid. Try again.", type);
          })
          .finally(() => this.pending.delete(key)),
      );
    return this.pending.get(key);
  }
  async play(type: string, id: string) {
    const channel = type === 'motion' ? 'motion' : 'expression';
    const seq = ++this.sequences[channel];
    const m = await this.asset(type, id);
    if (this.disposed || this.stopped || seq !== this.sequences[channel]) return false;
    if (type === 'motion') {
      this._motionManager.setReservePriority(3);
      this._motionManager.startMotionPriority(m, false, 3);
      this.lastMotion = id;
      this.activeMotion = id;
      this.motionElapsed = 0;
      this.motionPlays++;
    } else {
      this._expressionManager.startMotion(m, false);
      this.lastExpression = id;
    }
    return true;
  }
  idleNow() {
    if (this.disposed) return;
    this.sequences.motion++;
    stopQueue(this._motionManager);
    this._motionManager.setReservePriority(0);
    const idle = this.motions.get(this.idle);
    if (idle) this._motionManager.startMotionPriority(idle, false, 1);
    this.lastMotion = this.activeMotion = this.idle;
    this.motionElapsed = 0;
  }
  resetExpression() {
    if (this.disposed) return;
    this.sequences.expression++;
    // stopAllMotions alone retains expression blending/overwrite parameter lists.
    // release does not release the inherited queue; drain it before rebuilding.
    stopQueue(this._expressionManager);
    this._expressionManager.release();
    this._expressionManager = new CubismExpressionMotionManager();
    this.lastExpression = '';
    // The frame saves its current motion baseline before expression effects. Restore
    // that baseline, not model defaults, without changing the active motion or layout.
    this.getModel().loadParameters();
  }
  cancelPending(type: string) {
    if (type === 'motion' || type === 'expression') this.sequences[type]++;
  }
  captureFrame(): Promise<Blob> {
    if (this.disposed || this.stopped || !this.isInitialized() || this.options.captureAllowed !== true || this.captureRequest) return Promise.reject(new Error("PNG capture is unavailable for this character."));
    return new Promise((resolve,reject)=>{
      const request:any={resolve,reject,copy:null,timer:null};
      this.captureRequest=request;
      request.timer=setTimeout(()=>{if(this.captureRequest===request)this.cancelCapture();},5000);
    });
  }
  cancelCapture() {
    const request=this.captureRequest;
    if(!request)return false;
    this.captureRequest=null;clearTimeout(request.timer);
    if(request.copy){request.copy.width=0;request.copy.height=0;}
    request.reject(cancelled());return true;
  }
  copyCaptureFrame() {
    const request=this.captureRequest;
    if(!request || request.copy)return;
    try{
      const copy=document.createElement('canvas');copy.width=this.canvas.width;copy.height=this.canvas.height;
      const context=copy.getContext('2d',{alpha:true});
      if(!context)throw new Error("PNG capture failed. Try again.");
      request.copy=copy;
      // drawModel and this copy run in one JS task, before a non-preserved WebGL
      // drawing buffer can be discarded. No DOM or speech bubble enters the PNG.
      context.drawImage(this.canvas,0,0);
      copy.toBlob((blob)=>{
        if(this.captureRequest!==request)return;
        this.captureRequest=null;clearTimeout(request.timer);copy.width=0;copy.height=0;
        if(!blob || blob.type!=='image/png' || blob.size>16*1024*1024)request.reject(new Error("PNG capture failed. Try again."));
        else request.resolve(blob);
      },'image/png');
    }catch(error){
      if(this.captureRequest===request){this.captureRequest=null;clearTimeout(request.timer);if(request.copy){request.copy.width=0;request.copy.height=0;}request.reject(error);}
    }
  }
  textureQuality() { return this.quality; }

  // The full image never gates the first draw. A paused, destroyed or replaced
  // instance must not update the texture bindings of its successor.
  private requestFull() {
    if (!this.upgrade || this.transfer || this.nextImage || this.quality !== 'preview') return;
    const owner = this.transfer = new AbortController();
    fullTexture(this.root, this.upgrade, owner.signal).then(image => {
      if (this.transfer === owner) this.nextImage = image;
    }, () => {
      if (this.transfer === owner) this.quality = 'degraded';
    }).finally(() => {
      if (this.transfer === owner) this.transfer = null;
    });
  }

  private installFull(image: HTMLImageElement) {
    const gl = this.gl;
    const active = gl.getParameter(gl.ACTIVE_TEXTURE);
    const premultiply = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
    gl.activeTexture(gl.TEXTURE0);
    const bound = gl.getParameter(gl.TEXTURE_BINDING_2D);
    let replacement: WebGLTexture | undefined;
    try {
      replacement = uploadTexture(gl, image, this.abort.signal);
      // resize() can rebuild the renderer while the image is in flight.
      const prior = this.textures[0];
      this.getRenderer().bindTexture(0, replacement);
      this.textures[0] = replacement;
      this.upgrade = null;
      if (prior) gl.deleteTexture(prior);
    } catch {
      if (replacement && !gl.isContextLost()) gl.deleteTexture(replacement);
      this.quality = 'degraded';
    } finally {
      gl.bindTexture(gl.TEXTURE_2D, bound && gl.isTexture(bound) ? bound : null);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply);
      gl.activeTexture(active);
    }
  }
  pause() {
    this.transfer?.abort();
    this.transfer = null;
    this.cancelCapture();
    this.resetGaze();
    this.stopped = true;
    this.sequences.motion++;
    this.sequences.expression++;
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
  }
  resume() {
    if (this.disposed || !this.isInitialized() || !this.stopped) return;
    if (this.upgrade) this.quality = 'preview';
    this.stopped = false;
    this.time = performance.now();
    this.frame = requestAnimationFrame((t) => this.tick(t));
  }
  tick(t: number) {
    this.frame = null;
    if (this.stopped || this.disposed) return;
    if (t - this.time < 1000 / 30 - 0.5) {
      this.frame = requestAnimationFrame((next) => this.tick(next));
      return;
    }
    // Match the exported idle still independently of display refresh rate.
    const dt = !this.frames && this.options.onFirstFrame ? 1 / 30 : Math.min((t - this.time) / 1000, 0.1);
    this.time = t;
    try {
      const renderStart = performance.now();
      const model = this.getModel();
      model.loadParameters();
      if (this._motionManager.isFinished()) {
        if (this.activeMotion !== this.idle) this.completedMotion = this.activeMotion;
        this.activeMotion = this.idle;
        this.motionElapsed = 0;
        this._motionManager.startMotionPriority(this.motions.get(this.idle), false, 1);
      }
      this.motionElapsed += dt;
      const updated = this._motionManager.updateMotion(model, dt);
      model.saveParameters();
      if (
        this.settings?.getEyeBlinkParameterCount() > 0 &&
        (!updated || !this.motionHasEyeBlink.get(this.activeMotion))
      ) {
        this._eyeBlink?.updateParameters(model, dt);
      }
      this._expressionManager.updateMotion(model, dt);
      this.breath?.updateParameters(model, dt);
      this.applyGaze(dt);
      this._physics?.evaluate(model, dt);
      this._pose?.updateParameters(model, dt);
      model.update();
      const gl = this.gl;
      if (this.nextImage && !gl.isContextLost()) {
        this.installFull(this.nextImage);
        this.nextImage = null;
      }
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      this.mvpMatrix.loadIdentity();
      this.mvpMatrix.scale((this.canvas.height / this.canvas.width) * 0.92, 0.92);
      this.mvpMatrix.multiplyByMatrix(this._modelMatrix);
      this.getRenderer().setMvpMatrix(this.mvpMatrix);
      this.getRenderer().setRenderState(null, [0, 0, this.canvas.width, this.canvas.height]);
      this.getRenderer().drawModel(this.shaderRoot);
      this.copyCaptureFrame();
      this.frames++;
      if (this.frames === 1 && typeof this.options.onFirstFrame === 'function') {
        try { this.options.onFirstFrame(); } catch { /* optional host cleanup */ }
      }
      if (!this.upgrade) this.quality = 'full';
      else this.requestFull();
      const cost = performance.now() - renderStart;
      this.renderTotal += cost;
      this.renderMax = Math.max(this.renderMax, cost);
      this.frame = requestAnimationFrame((t) => this.tick(t));
    } catch (e) {
      console.error('Haru rendering', e);
      this.pause();
      this.canvas.dispatchEvent(new CustomEvent('mascoterror', { detail: "Character rendering failed" }));
    }
  }
  state() {
    return {
      frames: this.frames,
      paused: this.stopped,
      motion: this.lastMotion,
      expression: this.lastExpression,
      activeMotion: this.activeMotion,
      motionElapsed: this.motionElapsed,
      completedMotion: this.completedMotion,
      motionPlays: this.motionPlays,
      renderMsAvg: this.frames ? this.renderTotal / this.frames : 0,
      renderMsMax: this.renderMax,
      cachedMotions: this.motions.size,
      cachedExpressions: this.expressions.size,
    };
  }
  destroy() {
    if (this.disposed) return;
    this.disposed = true;
    this.pause();
    this.nextImage = null;
    this.upgrade = null;
    this.abort.abort();
    stopQueue(this._expressionManager);
    this.release();
    if (this.breath) {
      CubismBreath.delete(this.breath);
      this.breath = null;
    }
    this.settings?.release?.();
    this.settings = null;
    for (const m of this.motions.values()) ACubismMotion.delete(m);
    for (const m of this.expressions.values()) ACubismMotion.delete(m);
    this.motions.clear();
    this.expressions.clear();
    const lost = this.gl.isContextLost();
    if (!lost) {
      for (const t of this.textures) if (t) this.gl.deleteTexture(t);
    }
    this.textures = [];
    if (lost || this.shaderInFlight) {
      CubismShaderManager_WebGL.deleteInstance();
      this.shaderInFlight = false;
    }
  }
}
(window as any).WZFHaruEngine = {
  create: async (
    canvas: HTMLCanvasElement,
    root: string,
    shaders: string,
    options: any = {},
    signal = new AbortController().signal,
  ) => {
    checkSignal(signal);
    if (!CubismFramework.isStarted()) CubismFramework.startUp();
    if (!CubismFramework.isInitialized()) CubismFramework.initialize();
    const instance = new Mascot(canvas, root, shaders, options);
    // Destroy synchronously on cancellation: the old create's eventual catch is then
    // idempotent and cannot release the shader manager of a newer create.
    const abort = () => instance.destroy();
    signal.addEventListener('abort', abort, { once: true });
    const contextLost = (event: Event) => {
      event.preventDefault();
      instance.abort.abort(
        new ResourceError('context-lost', "The graphics context was lost. Try again.", 'webgl'),
      );
    };
    canvas.addEventListener('webglcontextlost', contextLost);
    const timer = setTimeout(
      () =>
        instance.abort.abort(
          new ResourceError('timeout', "Character initialization timed out. Try again.", instance.stage),
        ),
      360000,
    );
    try {
      await instance.init();
      checkSignal(signal);
      checkSignal(instance.abort.signal);
      return instance;
    } catch (error) {
      instance.destroy();
      if (signal.aborted) throw signal.reason || cancelled();
      if (error instanceof ResourceError) {
        if (error.category === 'resource') error.category = instance.stage;
        throw error;
      }
      if ((error as any)?.name === 'AbortError') throw error;
      throw new ResourceError(
        'invalid',
        "Character resources are invalid. Retry or choose another character.",
        instance.stage,
      );
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      canvas.removeEventListener('webglcontextlost', contextLost);
    }
  },
};
