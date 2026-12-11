// The user textures of one effect: their layout for the core model and their
// binding at draw time (#429 TDD §4.6).
//
// Layout: frames of one texture asset (atlas frames) collapse onto one source,
// as in pixi8 EffectModel: `reindexing` maps the effect's texture index to the
// source, `remapping` holds each frame's UV affine. Every source has straight
// alpha (the contract of supported Cocos assets). A frame changing its UVs or
// texture (dynamic atlas) invalidates the whole layout: the owner rebuilds the
// model.
//
// Binding (hot, no allocations): the CURRENT gfx texture of each source (the
// engine replaces it on reset()/setMipRange()), its WebGLTexture through the
// public getTextureHandle() — the WebGL2 backend returns the GL object — and a
// sampler built from the asset's sampler. getTextureHandle is taken from the
// prototype chain: in the editor gfx objects are Proxies whose `get` makes a new
// wrapper function on every read.

import { remapFromSpriteFrameUv } from './AtlasRemap';
import { SamplerCache, SamplerInfoLike } from './SamplerCache';

const GL_TEXTURE0 = 0x84C0, GL_TEXTURE_2D = 0x0DE1;
const TEXTURE_TYPE_TEX2D = 1;

export interface GfxTextureLike {
    readonly info: { readonly type: number };
    readonly viewInfo: { readonly baseLevel: number; readonly levelCount: number };
    getTextureHandle(): unknown;
}

export interface GfxSamplerLike {
    readonly info: SamplerInfoLike;
}

export interface TextureAssetLike {
    getGFXTexture(): GfxTextureLike | null;
    getGFXSampler(): GfxSamplerLike;
}

export interface SpriteFrameLike {
    readonly texture: TextureAssetLike;
    readonly uv: ArrayLike<number>;
    on(event: string, cb: () => void, target?: unknown): unknown;
    off(event: string, cb: () => void, target?: unknown): unknown;
}

type HandleFn = (this: GfxTextureLike) => unknown;

let _handleProto: object | null = null;
let _handleFn: HandleFn | null = null;

function lookupOwn(proto: object): HandleFn | null {
    for (let p: object | null = proto; p; p = Object.getPrototypeOf(p)) {
        const d = Object.getOwnPropertyDescriptor(p, 'getTextureHandle');
        if (d) return typeof d.value === 'function' ? d.value : null;
    }
    return null;
}

/** The texture's WebGLTexture, or null. Hot. */
export function glTextureOf(texture: GfxTextureLike): WebGLTexture | null {
    const proto = Object.getPrototypeOf(texture);
    if (proto !== _handleProto) {
        _handleFn = lookupOwn(proto);
        _handleProto = proto;
    }
    if (!_handleFn) return null;
    const handle = _handleFn.call(texture);
    return handle instanceof WebGLTexture ? handle : null;
}

export class EffectTextures {
    /** Distinct texture assets, bound to units 0..N-1. */
    readonly sources: TextureAssetLike[] = [];
    readonly reindexing: number[] = [];
    readonly remapping: number[][] = [];
    readonly straightAlpha: boolean[] = [];
    /** Why bindUnits() last failed, empty when it did not. */
    bindError = '';

    private readonly _frames: SpriteFrameLike[];
    private _onChanged: (() => void) | null = null;
    private _event = '';

    /** Throws when a frame is missing: the loader already reported why. */
    constructor(frames: ReadonlyArray<SpriteFrameLike | null>) {
        const list: SpriteFrameLike[] = [];
        for (let i = 0; i < frames.length; i++) {
            const frame = frames[i];
            if (!frame || !frame.texture) throw new Error(`texture ${i} is not loaded`);
            list.push(frame);
            let source = this.sources.indexOf(frame.texture);
            if (source === -1) {
                source = this.sources.length;
                this.sources.push(frame.texture);
                this.straightAlpha.push(true);
            }
            this.reindexing.push(source);
            this.remapping.push(remapFromSpriteFrameUv(frame.uv));
        }
        this._frames = list;
    }

    /** Calls `onChanged` once when any frame's UVs or texture change. */
    watch(event: string, onChanged: () => void): void {
        this.unwatch();
        this._event = event;
        this._onChanged = onChanged;
        for (const f of this._frames) f.on(event, this._changed, this);
    }

    unwatch(): void {
        if (!this._onChanged) return;
        for (const f of this._frames) f.off(this._event, this._changed, this);
        this._onChanged = null;
    }

    /** Binds source i to unit i with its sampler. False (see bindError) when a texture is unusable. Hot. */
    bindUnits(gl: WebGL2RenderingContext, samplers: SamplerCache): boolean {
        const sources = this.sources;
        for (let i = 0; i < sources.length; i++) {
            const asset = sources[i];
            const texture = asset.getGFXTexture();
            if (!texture) return this._fail('a texture has no GPU texture');
            if (texture.info.type !== TEXTURE_TYPE_TEX2D) return this._fail('only 2D textures are supported');
            const glTexture = glTextureOf(texture);
            if (!glTexture) return this._fail('getTextureHandle() gave no WebGLTexture');
            const gfxSampler = asset.getGFXSampler();
            const view = texture.viewInfo;
            const sampler = samplers.get(gfxSampler, gfxSampler.info, view.baseLevel, view.baseLevel + view.levelCount);
            if (!sampler) return this._fail('could not create a sampler');
            gl.activeTexture(GL_TEXTURE0 + i);
            gl.bindTexture(GL_TEXTURE_2D, glTexture);
            gl.bindSampler(i, sampler);
        }
        return true;
    }

    private _fail(message: string): boolean {
        this.bindError = message;
        return false;
    }

    private _changed(): void {
        const cb = this._onChanged;
        this.unwatch();
        if (cb) cb();
    }
}
