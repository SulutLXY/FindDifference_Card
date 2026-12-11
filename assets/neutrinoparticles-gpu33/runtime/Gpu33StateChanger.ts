import { GlStateMirror } from './GlStateMirror';

// The GPU33 core's render-state callbacks (Module.npStateChanger, the direct EM_JS
// bridge of core >= 1.2.0: plain numbers, no embind marshalling) for the Cocos 3
// host (#429 TDD §4.3). State is applied to GL directly; the GlStateMirror bracket
// around every core call records it and puts the engine's state back.
//
// The policy depends on the bracket phase:
//   Offscreen — init/update/preRender: applied as the core asks;
//   Draw3D/Draw2D — the final draw inside the engine's pass: depth state belongs to
//     the phantom's pipeline state (R4: 3D depth test on + write off, 2D no depth),
//     so the core's depth requests are ignored.

export enum Gpu33Phase {
    Offscreen = 0,
    Draw3D = 1,
    Draw2D = 2,
}

/** The enum values of a loaded core module this changer needs. */
export interface Gpu33Enums {
    BlendFunc: Record<'ONE__ONE' | 'SRC_ALPHA__ONE_MINUS_SRC_ALPHA' | 'ONE__ONE_MINUS_SRC_ALPHA'
        | 'SRC_ALPHA__ONE' | 'ZERO__SRC_COLOR', { value: number }>;
    CullFace: Record<'FRONT_AND_BACK' | 'BACK', { value: number }>;
    DepthFunc: Record<'LESS' | 'GREATER', { value: number }>;
}

const GL_TEXTURE0 = 0x84C0;
const GL_BLEND = 0x0BE2, GL_DEPTH_TEST = 0x0B71, GL_CULL_FACE = 0x0B44;
const GL_ZERO = 0, GL_ONE = 1, GL_SRC_COLOR = 0x0300, GL_SRC_ALPHA = 0x0302, GL_ONE_MINUS_SRC_ALPHA = 0x0303;
const GL_BACK = 0x0405, GL_LESS = 0x0201, GL_GREATER = 0x0204;

export class Gpu33StateChanger {
    phase: Gpu33Phase = Gpu33Phase.Offscreen;

    private readonly _gl: WebGL2RenderingContext;
    private readonly _mirror: GlStateMirror;

    private _blendOneOne = -1;
    private _blendNormal = -1;
    private _blendNormalPremul = -1;
    private _blendAdd = -1;
    private _blendMultiply = -1;
    private _cullBack = -1;
    private _depthGreater = -1;

    constructor(mirror: GlStateMirror) {
        this._mirror = mirror;
        this._gl = mirror.gl;
    }

    /** Resolves the enum values of the loaded module (they arrive as numbers). */
    bindModule(npgpu: Gpu33Enums): void {
        this._blendOneOne = npgpu.BlendFunc.ONE__ONE.value;
        this._blendNormal = npgpu.BlendFunc.SRC_ALPHA__ONE_MINUS_SRC_ALPHA.value;
        this._blendNormalPremul = npgpu.BlendFunc.ONE__ONE_MINUS_SRC_ALPHA.value;
        this._blendAdd = npgpu.BlendFunc.SRC_ALPHA__ONE.value;
        this._blendMultiply = npgpu.BlendFunc.ZERO__SRC_COLOR.value;
        this._cullBack = npgpu.CullFace.BACK.value;
        this._depthGreater = npgpu.DepthFunc.GREATER.value;
    }

    enableDepthTest(value: boolean): void {
        if (this.phase !== Gpu33Phase.Offscreen) return;
        if (value) this._gl.enable(GL_DEPTH_TEST);
        else this._gl.disable(GL_DEPTH_TEST);
    }

    enableBlend(value: boolean): void {
        if (value) this._gl.enable(GL_BLEND);
        else this._gl.disable(GL_BLEND);
    }

    enableProgramPointSize(_value: boolean): void {
        // Always on in WebGL.
    }

    blendFunc(value: number): void {
        const gl = this._gl;
        if (value === this._blendNormal) gl.blendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA);
        else if (value === this._blendNormalPremul) gl.blendFunc(GL_ONE, GL_ONE_MINUS_SRC_ALPHA);
        else if (value === this._blendAdd) gl.blendFunc(GL_SRC_ALPHA, GL_ONE);
        else if (value === this._blendMultiply) gl.blendFunc(GL_ZERO, GL_SRC_COLOR);
        else if (value === this._blendOneOne) gl.blendFunc(GL_ONE, GL_ONE);
    }

    // FRONT_AND_BACK is how the core asks for "no culling" (with culling enabled it
    // would cull everything); BACK culls back faces.
    cullFace(value: number): void {
        const gl = this._gl;
        if (value === this._cullBack) {
            gl.enable(GL_CULL_FACE);
            gl.cullFace(GL_BACK);
        } else {
            gl.disable(GL_CULL_FACE);
        }
    }

    depthFunc(value: number): void {
        if (this.phase !== Gpu33Phase.Offscreen) return;
        this._gl.depthFunc(value === this._depthGreater ? GL_GREATER : GL_LESS);
    }

    activeTexture(index: number): void {
        this._gl.activeTexture(GL_TEXTURE0 + index);
    }

    // The core binds its textures without sampler objects; Cocos WebGL2 keeps
    // sampler objects on units, which would override the core's texture
    // parameters (e.g. linear filtering on an integer texture). The bracket
    // restores the engine's sampler.
    notifyBeforeTextureBound(_type: number, _id: number): void {
        this._gl.bindSampler(this._mirror.activeUnit, null);
    }

    notifyBeforeRender(): void {
        // State is applied immediately.
    }
}
