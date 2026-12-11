// WebGL samplers for effect textures, built from the asset's gfx sampler (#429 TDD §4.6).
//
// The engine's own WebGLSampler sits behind mangled members, so the host creates
// its own from the public `sampler.info`, the way the engine does: one per
// (gfx sampler, minLod, maxLod), with the texture view's levels as the LOD range
// (webgl2-sampler.ts getGLSampler), filters and wraps mapped as in
// WebGL2CmdFuncPrepareSamplerInfo. The WebGL2 backend ignores maxAnisotropy; so
// does this cache. Lookups are hot: no allocations once a sampler exists.

/** gfx.Filter / gfx.Address values (gfx/base/define.ts). */
const FILTER_POINT = 1, FILTER_LINEAR = 2, FILTER_ANISOTROPIC = 3;
const GL_NEAREST = 0x2600, GL_LINEAR = 0x2601;
const GL_NEAREST_MIPMAP_NEAREST = 0x2700, GL_LINEAR_MIPMAP_NEAREST = 0x2701;
const GL_NEAREST_MIPMAP_LINEAR = 0x2702, GL_LINEAR_MIPMAP_LINEAR = 0x2703;
const GL_REPEAT = 0x2901, GL_MIRRORED_REPEAT = 0x8370, GL_CLAMP_TO_EDGE = 0x812F;
const GL_TEXTURE_MAG_FILTER = 0x2800, GL_TEXTURE_MIN_FILTER = 0x2801;
const GL_TEXTURE_WRAP_S = 0x2802, GL_TEXTURE_WRAP_T = 0x2803, GL_TEXTURE_WRAP_R = 0x8072;
const GL_TEXTURE_MIN_LOD = 0x813A, GL_TEXTURE_MAX_LOD = 0x813B;
// Address.WRAP, MIRROR, CLAMP, BORDER (BORDER is clamped, as in the engine).
const WRAPS = [GL_REPEAT, GL_MIRRORED_REPEAT, GL_CLAMP_TO_EDGE, GL_CLAMP_TO_EDGE];

/** The slice of gfx.SamplerInfo used. */
export interface SamplerInfoLike {
    minFilter: number;
    magFilter: number;
    mipFilter: number;
    addressU: number;
    addressV: number;
    addressW: number;
}

export function glMinFilter(info: SamplerInfoLike): number {
    const mipLinear = info.mipFilter === FILTER_LINEAR || info.mipFilter === FILTER_ANISOTROPIC;
    const mipPoint = info.mipFilter === FILTER_POINT;
    if (info.minFilter === FILTER_LINEAR || info.minFilter === FILTER_ANISOTROPIC) {
        return mipLinear ? GL_LINEAR_MIPMAP_LINEAR : mipPoint ? GL_LINEAR_MIPMAP_NEAREST : GL_LINEAR;
    }
    return mipLinear ? GL_NEAREST_MIPMAP_LINEAR : mipPoint ? GL_NEAREST_MIPMAP_NEAREST : GL_NEAREST;
}

export function glMagFilter(info: SamplerInfoLike): number {
    return info.magFilter === FILTER_LINEAR || info.magFilter === FILTER_ANISOTROPIC ? GL_LINEAR : GL_NEAREST;
}

export function glWrap(address: number): number {
    return WRAPS[address] ?? GL_REPEAT;
}

interface Entry {
    key: object;
    minLod: number;
    maxLod: number;
    sampler: WebGLSampler;
}

export class SamplerCache {
    private readonly _gl: WebGL2RenderingContext;
    private readonly _entries: Entry[] = [];

    constructor(gl: WebGL2RenderingContext) {
        this._gl = gl;
    }

    get size(): number {
        return this._entries.length;
    }

    /** `key` is the gfx sampler; `info` its public info. Null when GL refuses to create one. */
    get(key: object, info: SamplerInfoLike, minLod: number, maxLod: number): WebGLSampler | null {
        const entries = this._entries;
        for (let i = 0; i < entries.length; i++) {
            const e = entries[i];
            if (e.key === key && e.minLod === minLod && e.maxLod === maxLod) return e.sampler;
        }
        return this._create(key, info, minLod, maxLod);
    }

    /** Deletes every sampler. Samplers must not be bound by then. */
    dispose(): void {
        for (const e of this._entries) this._gl.deleteSampler(e.sampler);
        this._entries.length = 0;
    }

    private _create(key: object, info: SamplerInfoLike, minLod: number, maxLod: number): WebGLSampler | null {
        const gl = this._gl;
        const sampler = gl.createSampler();
        if (!sampler) return null;
        gl.samplerParameteri(sampler, GL_TEXTURE_MIN_FILTER, glMinFilter(info));
        gl.samplerParameteri(sampler, GL_TEXTURE_MAG_FILTER, glMagFilter(info));
        gl.samplerParameteri(sampler, GL_TEXTURE_WRAP_S, glWrap(info.addressU));
        gl.samplerParameteri(sampler, GL_TEXTURE_WRAP_T, glWrap(info.addressV));
        gl.samplerParameteri(sampler, GL_TEXTURE_WRAP_R, glWrap(info.addressW));
        gl.samplerParameterf(sampler, GL_TEXTURE_MIN_LOD, minLod);
        gl.samplerParameterf(sampler, GL_TEXTURE_MAX_LOD, maxLod);
        this._entries.push({ key, minLod, maxLod, sampler });
        return sampler;
    }
}
