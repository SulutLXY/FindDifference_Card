// A 1x1 colour target the host binds for a sort pass (#429 §4.4): without depth
// emitters the core's pass leaves the bound framebuffer in place, and its
// points would land in the camera's image. Immutable storage (texStorage2D):
// no unpack state involved. Create inside a bracket: the mirror restores the
// bindings this changes; dispose() only deletes its own objects (the mirror
// drops their bindings), so it needs none.

const TEXTURE_2D = 0x0DE1;
const RGBA8 = 0x8058;
const FRAMEBUFFER = 0x8D40;
const COLOR_ATTACHMENT0 = 0x8CE0;
const FRAMEBUFFER_COMPLETE = 0x8CD5;

export class ScratchTarget {
    private readonly _gl: WebGL2RenderingContext;
    private _fbo: WebGLFramebuffer | null;
    private _tex: WebGLTexture | null;

    constructor(gl: WebGL2RenderingContext) {
        this._gl = gl;
        this._tex = gl.createTexture();
        this._fbo = gl.createFramebuffer();
        // A null framebuffer would bind the default one: its status, and then the pass, would go there.
        if (!this._tex || !this._fbo) {
            this.dispose();
            throw new Error('the sort scratch target could not be created');
        }
        gl.bindTexture(TEXTURE_2D, this._tex);
        gl.texStorage2D(TEXTURE_2D, 1, RGBA8, 1, 1);
        gl.bindFramebuffer(FRAMEBUFFER, this._fbo);
        gl.framebufferTexture2D(FRAMEBUFFER, COLOR_ATTACHMENT0, TEXTURE_2D, this._tex, 0);
        const status = gl.checkFramebufferStatus(FRAMEBUFFER);
        if (status !== FRAMEBUFFER_COMPLETE) {
            this.dispose();
            throw new Error(`the sort scratch target is incomplete (0x${status.toString(16)})`);
        }
    }

    /** Binds it as the render target with a 1x1 viewport. Hot. */
    use(): void {
        const gl = this._gl;
        gl.bindFramebuffer(FRAMEBUFFER, this._fbo);
        gl.viewport(0, 0, 1, 1);
    }

    dispose(): void {
        const gl = this._gl;
        if (this._fbo) gl.deleteFramebuffer(this._fbo);
        if (this._tex) gl.deleteTexture(this._tex);
        this._fbo = null;
        this._tex = null;
    }
}
