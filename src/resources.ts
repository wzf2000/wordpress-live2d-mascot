// Only the one retry tolerates longer pauses. Execution and decode keep
// their own fixed budgets. A slow trickle cannot extend the outer deadline.
export const RESOURCE_TIMEOUT_MS = 15000;
const RETRY_IDLE_MS = 45000;
const MAX_DOWNLOAD_MS = 240000;
const MAX_RESOURCE_BYTES = 64 * 1024 * 1024;
export class ResourceError extends Error {
  constructor(
    public code: string,
    message: string,
    public category: string = 'resource',
  ) {
    super(message);
    this.name = 'ResourceError';
  }
}
export const cancelled = () => new DOMException("Loading cancelled", 'AbortError');
export function checkSignal(signal: AbortSignal) {
  if (signal.aborted) throw signal.reason || cancelled();
}
export type ResourceSpan = {
  ordinal: number;
  finish: (error?: unknown, bodyBytes?: number | null) => void;
};
function finishSpan(span: ResourceSpan | undefined, error?: unknown, bodyBytes: number | null = null) {
  try { span?.finish(error, bodyBytes); } catch { /* Diagnostics cannot change resource results. */ }
}
export function bounded<T>(
  work: (signal: AbortSignal, progress: () => void) => Promise<T>,
  signal: AbortSignal,
  timeoutMs = RESOURCE_TIMEOUT_MS,
  span?: ResourceSpan,
  bodyBytes: () => number | null = () => null,
): Promise<T> {
  try { checkSignal(signal); } catch (error) { finishSpan(span, error); return Promise.reject(error); }
  return new Promise((resolve, reject) => {
    const controller = new AbortController();
    let settled = false;
    const finish = (error?: unknown, value?: T) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      if (span) {
        let size: number | null = null;
        if (!error) { try { size = bodyBytes(); } catch { /* Optional diagnostics only. */ } }
        finishSpan(span, error, size);
      }
      if (error) reject(error);
      else resolve(value as T);
    };
    const abort = () => {
      const error = signal.reason || cancelled();
      controller.abort(error);
      finish(error);
    };
    const expire = () => {
      const error = new ResourceError('timeout', "Resource loading timed out. Try again.");
      controller.abort(error);
      finish(error);
    };
    let timer = setTimeout(expire, timeoutMs);
    const progress = () => {
      if (settled) return;
      clearTimeout(timer);
      timer = setTimeout(expire, timeoutMs);
    };
    signal.addEventListener('abort', abort, { once: true });
    Promise.resolve()
      .then(() => {
        checkSignal(controller.signal);
        return work(controller.signal, progress);
      })
      .then(
        (value) => finish(undefined, value),
        (error) => finish(error),
      );
  });
}
type BodyType = 'bytes' | 'blob' | 'text';

async function readBody(response: Response, type: BodyType, signal: AbortSignal, progress: () => void) {
  // Older WebViews may have fetch but not expose the response stream.
  if (!response.body?.getReader) {
    const value = type === 'blob' ? await response.blob() : await response.arrayBuffer();
    if ((value instanceof Blob ? value.size : value.byteLength) > MAX_RESOURCE_BYTES)
      throw new ResourceError('invalid', "Character resources are invalid. Retry or choose another character.");
    return value;
  }
  const reader = response.body.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      checkSignal(signal);
      const { value, done } = await reader.read();
      if (done) break;
      if (!value.byteLength) continue;
      length += value.byteLength;
      if (length > MAX_RESOURCE_BYTES) {
        cancel();
        throw new ResourceError('invalid', "Character resources are invalid. Retry or choose another character.");
      }
      chunks.push(value);
      progress();
    }
    checkSignal(signal);
    if (type === 'blob') return new Blob(chunks, { type: response.headers.get('content-type') || '' });
    const data = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      data.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return data.buffer;
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}

function retryDelay(signal: AbortSignal) {
  checkSignal(signal);
  return new Promise<void>((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(signal.reason || cancelled()); };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, 400);
    signal.addEventListener('abort', stop, { once: true });
  });
}

export function resource(
  url: string,
  signal: AbortSignal,
  type: BodyType = 'bytes',
  span?: ResourceSpan,
  budgetMs = MAX_DOWNLOAD_MS,
  variant?: 'preview' | 'full' | 'poster',
) {
  let bodyBytes: number | null = null;
  return bounded(async (overall) => {
    // Exactly one diagnostic event across attempts. Only retry idempotent GETs,
    // never invalid data, permission failures, explicit cancellation or Retry-After.
    for (let attempt = 0; ; attempt++) {
      let transient = false;
      try {
        const raw = await bounded(async (request, progress) => {
          let response: Response;
          try {
            response = await fetch(url, {
              signal: request, credentials: 'omit',
              ...(variant === 'poster' ? {priority: 'high' as const} : {}),
              ...(variant ? {mode: 'same-origin' as const, redirect: 'error' as const} : {}),
            });
          } catch {
            checkSignal(request);
            throw new ResourceError('network', "Network connection failed. Check your connection and retry.");
          }
          checkSignal(request);
          if (!response.ok) {
            transient = [408, 502, 503, 504].includes(response.status) && !response.headers?.has('retry-after');
            void response.body?.cancel().catch(() => {});
            throw new ResourceError(
              'http',
              response.status === 404
                ? "Character resources are missing. Retry or choose another character."
                : "Resources cannot be downloaded right now. Try again later.",
            );
          }
          progress();
          try {
            return await readBody(response, type, request, progress);
          } catch (error) {
            checkSignal(request);
            if (error instanceof ResourceError) throw error;
            throw new ResourceError('network', "Resource download interrupted. Check your connection and retry.");
          }
        }, overall, attempt === 0 ? RESOURCE_TIMEOUT_MS : RETRY_IDLE_MS);
        checkSignal(overall);
        bodyBytes = raw instanceof Blob ? raw.size : raw.byteLength;
        return type === 'text' ? new TextDecoder().decode(raw as ArrayBuffer) : raw;
      } catch (error) {
        checkSignal(overall);
        if (variant === 'preview' || variant === 'poster' || attempt || !(error instanceof ResourceError) ||
            !(transient || error.code === 'timeout' || error.code === 'network')) throw error;
        await retryDelay(overall);
      }
    }
  }, signal, budgetMs, span, () => bodyBytes);
}
export async function bytes(url: string, signal: AbortSignal, span?: ResourceSpan) {
  return (await resource(url, signal, 'bytes', span)) as ArrayBuffer;
}
export function jsonResource(raw: ArrayBuffer) {
  try {
    return JSON.parse(new TextDecoder().decode(raw));
  } catch {
    throw new ResourceError('invalid', "Character resource format is invalid. Retry or choose another character.");
  }
}
export function decodeImage(blob: Blob, signal: AbortSignal, span?: ResourceSpan) {
  return bounded(
    (imageSignal) =>
      new Promise<HTMLImageElement>((resolve, reject) => {
        const url = URL.createObjectURL(blob);
        const img = new Image();
        const cleanup = () => {
          img.onload = img.onerror = null;
          imageSignal.removeEventListener('abort', abort);
          URL.revokeObjectURL(url);
        };
        const abort = () => {
          cleanup();
          img.src = '';
          reject(imageSignal.reason || cancelled());
        };
        imageSignal.addEventListener('abort', abort, { once: true });
        img.onload = () => {
          cleanup();
          resolve(img);
        };
        img.onerror = () => {
          cleanup();
          reject(new ResourceError('texture-decode', "The character texture cannot be decoded. Retry or choose another character."));
        };
        img.src = url;
      }),
    signal,
    RESOURCE_TIMEOUT_MS,
    span,
  ).catch((error) => {
    checkSignal(signal);
    if (error instanceof ResourceError || error?.name === 'AbortError') throw error;
    throw new ResourceError('texture-decode', "The character texture cannot be decoded. Retry or choose another character.", 'texture');
  });
}

// Keep URLs, driver errors and device capabilities out of visitor-facing errors.
export async function textureResource(url: string, signal: AbortSignal, span?: ResourceSpan) {
  try {
    return await resource(url, signal, 'blob', span) as Blob;
  } catch (error) {
    checkSignal(signal);
    if (error instanceof ResourceError && ['network', 'http'].includes(error.code)) {
      throw new ResourceError('texture-download', error.code === 'http' && error.message === 'Character resources are missing. Retry or choose another character.'
        ? "The character texture is missing. Choose another character or ask the site administrator to repair it."
        : "The character texture could not be downloaded. Retry later or choose another character.", 'texture');
    }
    throw error;
  }
}

// The source is the exact model reference, never a user-supplied URL. Both
// optional files must be siblings of model3 on this site, with immutable names.
export type TexturePreview = { source: string; file: string; full?: string };
export function texturePlan(root: string, files: string[], options: any): TexturePreview | null {
  const hint = options.texturePreview;
  if (!hint || options.captureAllowed === true || files.length !== 1 ||
      typeof hint.source !== 'string' || hint.source !== files[0] || !hint.source.endsWith('.png') ||
      !/^[A-Za-z0-9_./-]+$/.test(hint.source) || hint.source.split('/').some((s: string) => !s || s === '.' || s === '..') ||
      typeof hint.file !== 'string' || !/^preview-[0-9a-f]{16}\.webp$/.test(hint.file) ||
      (hint.full !== undefined && (typeof hint.full !== 'string' || !/^full-[0-9a-f]{16}\.webp$/.test(hint.full)))) return null;
  try {
    const base = new URL(root, location.href);
    if (base.origin !== location.origin || !/^https?:$/.test(base.protocol) ||
        base.username || base.password || base.search || base.hash || !base.pathname.endsWith('/')) return null;
  } catch { return null; }
  return {source: files[0], file: hint.file, full: hint.full};
}

type Trace = (kind: string, stage: string, ordinal?: number) => ResourceSpan | undefined;

async function readTexture(url: string, signal: AbortSignal, trace?: Trace, variant?: 'preview' | 'full') {
  const span = trace?.('texture', 'download');
  const blob = variant
    ? await resource(url, signal, 'blob', span, variant === 'preview' ? 30000 : MAX_DOWNLOAD_MS, variant) as Blob
    : await textureResource(url, signal, span);
  return decodeImage(blob, signal, trace?.('texture', 'decode', span?.ordinal));
}

async function cachedTexture(url: string, signal: AbortSignal) {
  // A cache miss must never put the HD body in competition with the first frame.
  const req = new Request(url, {cache: 'only-if-cached', mode: 'same-origin', redirect: 'error', credentials: 'omit'});
  if (req.cache !== 'only-if-cached') return null;
  return bounded(async s => {
    const response = await fetch(req, {signal: s});
    if (response.status !== 200) return null;
    const blob = await readBody(response, 'blob', s, () => {}) as Blob;
    return decodeImage(blob, s);
  }, signal, 500);
}

export async function firstTexture(root: string, file: string, plan: TexturePreview | null, signal: AbortSignal, trace?: Trace) {
  if (plan) {
    // Users upgrading from an older release may already have the original PNG.
    for (const name of plan.full ? [plan.full, file] : [file]) {
      try {
        const cached = await cachedTexture(root + name, signal);
        if (!cached) continue;
        trace?.('texture', 'reuse')?.finish();
        return { image: cached, preview: false };
      } catch { checkSignal(signal); }
    }
    try {
      const image = await readTexture(root + plan.file, signal, trace, 'preview');
      return {image, preview: true};
    } catch { checkSignal(signal); }
  }
  return {image: await readTexture(root + file, signal, trace), preview: false};
}

export async function fullTexture(root: string, plan: TexturePreview, signal: AbortSignal) {
  if (plan.full) {
    try { return await readTexture(root + plan.full, signal, undefined, 'full'); }
    catch { checkSignal(signal); }
  }
  return readTexture(root + plan.source, signal);
}
export function uploadTexture(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  image: HTMLImageElement,
  signal: AbortSignal,
): WebGLTexture {
  checkSignal(signal);
  let texture: WebGLTexture | null = null;
  const context = () => {
    if (gl.isContextLost()) throw new ResourceError('context-lost', "The graphics context was lost. Try again.", 'webgl');
  };
  try {
    context();
    const max = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    if (!Number.isInteger(image.naturalWidth) || !Number.isInteger(image.naturalHeight) ||
        image.naturalWidth <= 0 || image.naturalHeight <= 0) {
      throw new ResourceError('texture-decode', "The character texture cannot be decoded. Retry or choose another character.", 'texture');
    }
    if (typeof max !== 'number' || max <= 0) throw Error();
    if (image.naturalWidth > max || image.naturalHeight > max) {
      throw new ResourceError('texture-size', "This character texture is too large for this device. Choose another character or device.", 'texture');
    }
    // Do not let an earlier rendering failure turn into an apparently successful upload.
    if (gl.getError() !== gl.NO_ERROR) throw Error();
    texture = gl.createTexture();
    if (!texture) throw Error();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    const isPot = (n: number) => n > 0 && (n & (n - 1)) === 0;
    const isWebGL2 =
      typeof WebGL2RenderingContext !== 'undefined' &&
      gl instanceof WebGL2RenderingContext;
    const canMipmap =
      typeof gl.generateMipmap === 'function' &&
      typeof gl.LINEAR_MIPMAP_LINEAR === 'number' &&
      (isWebGL2 || (isPot(image.naturalWidth) && isPot(image.naturalHeight)));
    if (canMipmap) {
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      if (typeof gl.getExtension === 'function') {
        const aniso =
          gl.getExtension('EXT_texture_filter_anisotropic') ||
          gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic') ||
          gl.getExtension('MOZ_EXT_texture_filter_anisotropic');
        if (
          aniso &&
          typeof aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT === 'number' &&
          typeof aniso.TEXTURE_MAX_ANISOTROPY_EXT === 'number' &&
          typeof gl.texParameterf === 'function'
        ) {
          const maxAniso = gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT);
          if (typeof maxAniso === 'number' && Number.isFinite(maxAniso) && maxAniso > 1) {
            gl.texParameterf(
              gl.TEXTURE_2D,
              aniso.TEXTURE_MAX_ANISOTROPY_EXT,
              Math.min(4, maxAniso),
            );
          }
        }
      }
    } else {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    context();
    checkSignal(signal);
    if (gl.getError() !== gl.NO_ERROR) throw Error();
    return texture;
  } catch (error) {
    if (texture) gl.deleteTexture(texture);
    checkSignal(signal);
    context();
    if (error instanceof ResourceError) throw error;
    throw new ResourceError('texture-upload', "The character texture could not be displayed. Retry or choose another character.", 'texture');
  }
}

export async function loadIndexedTextures(
  gl: WebGLRenderingContext,
  root: string,
  files: string[],
  signal: AbortSignal,
  callbacks: {
    trace?: (kind: string, stage: string, ordinal?: number) => any;
    onBind?: (index: number, texture: WebGLTexture) => void;
    target?: (WebGLTexture | undefined)[];
    first?: HTMLImageElement;
  } = {},
): Promise<WebGLTexture[]> {
  const textures: (WebGLTexture | undefined)[] = callbacks.target || new Array(files.length);
  textures.length = files.length;
  await Promise.all(
    files.map(async (file, index) => {
      const img = index === 0 && callbacks.first
        ? callbacks.first : await readTexture(root + file, signal, callbacks.trace);
      checkSignal(signal);
      const t = uploadTexture(gl, img, signal);
      textures[index] = t;
      callbacks.onBind?.(index, t);
    }),
  );
  return textures as WebGLTexture[];
}

export function allShaderProgramsReady(shader: any): boolean {
  const sets = shader?._shaderSets;
  if (!shader?._isShaderLoaded || !Array.isArray(sets) || sets.length === 0) return false;
  const blendMap = shader._blendShaderSetMap;
  if (blendMap instanceof Map) {
    if (blendMap.size === 0 || sets.length < 11) return false;
    for (let i = 0; i < 11; i++) {
      if (!sets[i]?.shaderProgram) return false;
    }
    for (const base of blendMap.values()) {
      if (
        typeof base !== 'number' ||
        !sets[base]?.shaderProgram ||
        !sets[base + 1]?.shaderProgram ||
        !sets[base + 2]?.shaderProgram
      ) {
        return false;
      }
    }
    for (const entry of sets) {
      if (entry && entry.shaderProgram !== undefined && !entry.shaderProgram) return false;
    }
    return true;
  }
  return sets.every((entry: any) => !!entry?.shaderProgram);
}
