import { GlStateMirror } from './GlStateMirror';
import { Gpu33Phase, Gpu33StateChanger } from './Gpu33StateChanger';

// The bracket around every call into the GPU33 core (#429 TDD §4.3): records the
// engine's GL state with the mirror, normalizes the entry state for the phase,
// and restores the exact entry state on close.
//
// Entry state, every phase:
//   - VAO null: the core's VAO-bound changes (element buffer, attributes) never
//     reach an engine VAO; restoring the VAO restores its element binding.
//   - Emscripten's GL caches agree with the physical state. Emscripten keeps the
//     PIXEL_PACK/UNPACK bindings (as ids on the context object) and the unpack
//     alignment/row length (on Module.GL) and sizes or addresses texture uploads
//     from them, while the mirror restores the physical state behind its back.
//     So the PBO bindings are set to null with their cache, and the physical
//     unpack parameters to the cached values. Unpack flip/premultiply off: the
//     core's buffer uploads reject them.
// Offscreen additionally (init/update/preRender: the core's own targets): no
// scissor, stencil, depth, culling, rasterizer discard, polygon offset or
// alpha-to-coverage, full color mask; blending off with the ADD equation (the
// core's changer sets blend factors only, and turns blending on where needed). Draw phases keep the engine's pass state
// (target, viewport, scissor, the phantom's depth/stencil/blend).

/** The part of emscripten's Module.GL the bracket keeps in sync. */
export interface EmscriptenGlCache {
    unpackAlignment: number;
    unpackRowLength: number;
}

const GL_PIXEL_PACK_BUFFER = 0x88EB, GL_PIXEL_UNPACK_BUFFER = 0x88EC;
const GL_UNPACK_ALIGNMENT = 0x0CF5, GL_UNPACK_ROW_LENGTH = 0x0CF2;
const GL_UNPACK_FLIP_Y_WEBGL = 0x9240, GL_UNPACK_PREMULTIPLY_ALPHA_WEBGL = 0x9241;
const GL_SCISSOR_TEST = 0x0C11, GL_STENCIL_TEST = 0x0B90, GL_DEPTH_TEST = 0x0B71, GL_CULL_FACE = 0x0B44;
const GL_RASTERIZER_DISCARD = 0x8C89, GL_POLYGON_OFFSET_FILL = 0x8037, GL_SAMPLE_ALPHA_TO_COVERAGE = 0x809E;
const GL_BLEND = 0x0BE2, GL_FUNC_ADD = 0x8006;

export class Gpu33Bracket {
    readonly mirror: GlStateMirror;
    readonly changer: Gpu33StateChanger;
    private readonly _gl: WebGL2RenderingContext;
    private readonly _emGl: EmscriptenGlCache;

    constructor(mirror: GlStateMirror, changer: Gpu33StateChanger, emGl: EmscriptenGlCache) {
        this.mirror = mirror;
        this.changer = changer;
        this._gl = mirror.gl;
        this._emGl = emGl;
    }

    get isOpen(): boolean {
        return this.mirror.recording;
    }

    open(phase: Gpu33Phase): void {
        const gl = this._gl as any;
        this.mirror.begin();
        this.changer.phase = phase;

        gl.bindVertexArray(null);
        gl.bindBuffer(GL_PIXEL_PACK_BUFFER, null);
        gl.bindBuffer(GL_PIXEL_UNPACK_BUFFER, null);
        gl.currentPixelPackBufferBinding = 0;
        gl.currentPixelUnpackBufferBinding = 0;
        gl.pixelStorei(GL_UNPACK_ALIGNMENT, this._emGl.unpackAlignment);
        gl.pixelStorei(GL_UNPACK_ROW_LENGTH, this._emGl.unpackRowLength);
        gl.pixelStorei(GL_UNPACK_FLIP_Y_WEBGL, 0);
        gl.pixelStorei(GL_UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);

        if (phase === Gpu33Phase.Offscreen) {
            gl.disable(GL_SCISSOR_TEST);
            gl.disable(GL_STENCIL_TEST);
            gl.disable(GL_DEPTH_TEST);
            gl.disable(GL_CULL_FACE);
            gl.disable(GL_RASTERIZER_DISCARD);
            gl.disable(GL_POLYGON_OFFSET_FILL);
            gl.disable(GL_SAMPLE_ALPHA_TO_COVERAGE);
            gl.disable(GL_BLEND);
            gl.blendEquation(GL_FUNC_ADD);
            gl.colorMask(true, true, true, true);
        }
    }

    close(): void {
        this.changer.phase = Gpu33Phase.Offscreen;
        // Physical PBO bindings go back to the engine's; the emscripten cache keeps
        // the core's view until the next open() resets both.
        this.mirror.end();
    }
}
