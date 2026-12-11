// Mirror of the physical WebGL2 state, kept by wrapping the context's state
// mutators on the context instance (#429 TDD §4.3).
//
// Why: the GPU33 core and the host change GL state behind Cocos' back, and the
// engine's own state cache is unreachable (@mangle) and incomplete. The bracket
// contract is "restore the exact physical state of entry". Reading it with
// getParameter allocates (viewport, masks, colors return fresh arrays), so the
// state is tracked as it is set: every engine, core and host call goes through
// the wrappers. A cold snapshot taken once at install seeds the mirror.
//
// Recording is copy-on-write per state group: between begin() and end() the
// first change of a group saves its previous value; end() re-applies only those
// groups, through the original (unwrapped) functions. Nothing allocates after
// install: values live in preallocated arrays, wrappers take fixed arguments.
// Numbers live in a Float64Array and GL objects in their own array, so neither
// array changes elements kind. Allocation-free is measured, not assumed:
// tests/Allocations.test.ts (heap sampling) and tests/HotPathLint.test.ts.
//
// Not tracked on purpose: ELEMENT_ARRAY_BUFFER (VAO state — the host binds a
// null VAO on bracket entry, so the core's VAO-bound changes never reach an
// engine VAO, and restoring the VAO restores its element binding), per-FBO
// state (drawBuffers/readBuffer — the core sets it only on its own FBOs), TF
// object state (indexed TF bindings — likewise), texture/sampler/program
// object parameters.

const enum Kind {
    Program, Vao, Buffer, Framebuffer, TransformFeedback, ActiveTexture, Cap,
    BlendEquation, BlendFunc, BlendColor, CullFace, FrontFace, DepthFunc, DepthMask,
    ColorMask, StencilFunc, StencilOp, StencilMask, ClearColor, ClearDepth, ClearStencil,
    Viewport, Scissor, PolygonOffset, PixelStore, Texture, Sampler, UniformIndexed,
}

// GL enums (WebGL2), inlined so the module needs no live context to load.
const GL = {
    ARRAY_BUFFER: 0x8892, UNIFORM_BUFFER: 0x8A11, TRANSFORM_FEEDBACK_BUFFER: 0x8C8E,
    PIXEL_PACK_BUFFER: 0x88EB, PIXEL_UNPACK_BUFFER: 0x88EC, COPY_READ_BUFFER: 0x8F36,
    COPY_WRITE_BUFFER: 0x8F37, ELEMENT_ARRAY_BUFFER: 0x8893,
    ARRAY_BUFFER_BINDING: 0x8894, UNIFORM_BUFFER_BINDING: 0x8A28,
    TRANSFORM_FEEDBACK_BUFFER_BINDING: 0x8C8F, PIXEL_PACK_BUFFER_BINDING: 0x88ED,
    PIXEL_UNPACK_BUFFER_BINDING: 0x88EF, COPY_READ_BUFFER_BINDING: 0x8F36,
    COPY_WRITE_BUFFER_BINDING: 0x8F37,
    UNIFORM_BUFFER_START: 0x8A29, UNIFORM_BUFFER_SIZE: 0x8A2A,
    MAX_UNIFORM_BUFFER_BINDINGS: 0x8A2F, MAX_COMBINED_TEXTURE_IMAGE_UNITS: 0x8B4D,
    FRAMEBUFFER: 0x8D40, DRAW_FRAMEBUFFER: 0x8CA9, READ_FRAMEBUFFER: 0x8CA8,
    DRAW_FRAMEBUFFER_BINDING: 0x8CA6, READ_FRAMEBUFFER_BINDING: 0x8CAA,
    TRANSFORM_FEEDBACK: 0x8E22, TRANSFORM_FEEDBACK_BINDING: 0x8E25,
    CURRENT_PROGRAM: 0x8B8D, VERTEX_ARRAY_BINDING: 0x85B5,
    ACTIVE_TEXTURE: 0x84E0, TEXTURE0: 0x84C0,
    TEXTURE_2D: 0x0DE1, TEXTURE_3D: 0x806F, TEXTURE_2D_ARRAY: 0x8C1A, TEXTURE_CUBE_MAP: 0x8513,
    TEXTURE_BINDING_2D: 0x8069, TEXTURE_BINDING_3D: 0x806A, TEXTURE_BINDING_2D_ARRAY: 0x8C1D,
    TEXTURE_BINDING_CUBE_MAP: 0x8514, SAMPLER_BINDING: 0x8919,
    BLEND: 0x0BE2, CULL_FACE: 0x0B44, DEPTH_TEST: 0x0B71, SCISSOR_TEST: 0x0C11,
    STENCIL_TEST: 0x0B90, RASTERIZER_DISCARD: 0x8C89, POLYGON_OFFSET_FILL: 0x8037,
    SAMPLE_ALPHA_TO_COVERAGE: 0x809E, SAMPLE_COVERAGE: 0x80A0, DITHER: 0x0BD0,
    BLEND_EQUATION_RGB: 0x8009, BLEND_EQUATION_ALPHA: 0x883D,
    BLEND_SRC_RGB: 0x80C9, BLEND_DST_RGB: 0x80C8, BLEND_SRC_ALPHA: 0x80CB, BLEND_DST_ALPHA: 0x80CA,
    BLEND_COLOR: 0x8005, CULL_FACE_MODE: 0x0B45, FRONT_FACE: 0x0B46, DEPTH_FUNC: 0x0B74,
    DEPTH_WRITEMASK: 0x0B72, COLOR_WRITEMASK: 0x0C23,
    FRONT: 0x0404, BACK: 0x0405, FRONT_AND_BACK: 0x0408,
    STENCIL_FUNC: 0x0B92, STENCIL_REF: 0x0B97, STENCIL_VALUE_MASK: 0x0B93,
    STENCIL_BACK_FUNC: 0x8800, STENCIL_BACK_REF: 0x8CA3, STENCIL_BACK_VALUE_MASK: 0x8CA4,
    STENCIL_FAIL: 0x0B94, STENCIL_PASS_DEPTH_FAIL: 0x0B95, STENCIL_PASS_DEPTH_PASS: 0x0B96,
    STENCIL_BACK_FAIL: 0x8801, STENCIL_BACK_PASS_DEPTH_FAIL: 0x8802, STENCIL_BACK_PASS_DEPTH_PASS: 0x8803,
    STENCIL_WRITEMASK: 0x0B98, STENCIL_BACK_WRITEMASK: 0x8CA5,
    COLOR_CLEAR_VALUE: 0x0C22, DEPTH_CLEAR_VALUE: 0x0B73, STENCIL_CLEAR_VALUE: 0x0B91,
    VIEWPORT: 0x0BA2, SCISSOR_BOX: 0x0C10,
    POLYGON_OFFSET_FACTOR: 0x8038, POLYGON_OFFSET_UNITS: 0x2A00,
    PACK_ALIGNMENT: 0x0D05, UNPACK_ALIGNMENT: 0x0CF5, UNPACK_FLIP_Y_WEBGL: 0x9240,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241, UNPACK_COLORSPACE_CONVERSION_WEBGL: 0x9243,
    PACK_ROW_LENGTH: 0x0D02, PACK_SKIP_PIXELS: 0x0D04, PACK_SKIP_ROWS: 0x0D03,
    UNPACK_ROW_LENGTH: 0x0CF2, UNPACK_IMAGE_HEIGHT: 0x806E, UNPACK_SKIP_PIXELS: 0x0CF4,
    UNPACK_SKIP_ROWS: 0x0CF3, UNPACK_SKIP_IMAGES: 0x806D,
} as const;

const BUFFER_TARGETS: ReadonlyArray<[number, number]> = [
    [GL.ARRAY_BUFFER, GL.ARRAY_BUFFER_BINDING],
    [GL.UNIFORM_BUFFER, GL.UNIFORM_BUFFER_BINDING],
    [GL.TRANSFORM_FEEDBACK_BUFFER, GL.TRANSFORM_FEEDBACK_BUFFER_BINDING],
    [GL.PIXEL_PACK_BUFFER, GL.PIXEL_PACK_BUFFER_BINDING],
    [GL.PIXEL_UNPACK_BUFFER, GL.PIXEL_UNPACK_BUFFER_BINDING],
    [GL.COPY_READ_BUFFER, GL.COPY_READ_BUFFER_BINDING],
    [GL.COPY_WRITE_BUFFER, GL.COPY_WRITE_BUFFER_BINDING],
];
const CAPS: ReadonlyArray<number> = [
    GL.BLEND, GL.CULL_FACE, GL.DEPTH_TEST, GL.SCISSOR_TEST, GL.STENCIL_TEST, GL.RASTERIZER_DISCARD,
    GL.POLYGON_OFFSET_FILL, GL.SAMPLE_ALPHA_TO_COVERAGE, GL.SAMPLE_COVERAGE, GL.DITHER,
];
const PIXEL_STORE: ReadonlyArray<number> = [
    GL.PACK_ALIGNMENT, GL.UNPACK_ALIGNMENT, GL.UNPACK_FLIP_Y_WEBGL, GL.UNPACK_PREMULTIPLY_ALPHA_WEBGL,
    GL.UNPACK_COLORSPACE_CONVERSION_WEBGL, GL.PACK_ROW_LENGTH, GL.PACK_SKIP_PIXELS, GL.PACK_SKIP_ROWS,
    GL.UNPACK_ROW_LENGTH, GL.UNPACK_IMAGE_HEIGHT, GL.UNPACK_SKIP_PIXELS, GL.UNPACK_SKIP_ROWS,
    GL.UNPACK_SKIP_IMAGES,
];
const TEXTURE_TARGETS: ReadonlyArray<[number, number]> = [
    [GL.TEXTURE_2D, GL.TEXTURE_BINDING_2D],
    [GL.TEXTURE_3D, GL.TEXTURE_BINDING_3D],
    [GL.TEXTURE_2D_ARRAY, GL.TEXTURE_BINDING_2D_ARRAY],
    [GL.TEXTURE_CUBE_MAP, GL.TEXTURE_BINDING_CUBE_MAP],
];

const MIRROR_KEY = '__npGpu33GlStateMirror';

/** The original (unwrapped) mutators; restore goes through these. */
interface Originals {
    useProgram: WebGL2RenderingContext['useProgram'];
    bindVertexArray: WebGL2RenderingContext['bindVertexArray'];
    bindBuffer: WebGL2RenderingContext['bindBuffer'];
    bindBufferBase: WebGL2RenderingContext['bindBufferBase'];
    bindBufferRange: WebGL2RenderingContext['bindBufferRange'];
    bindFramebuffer: WebGL2RenderingContext['bindFramebuffer'];
    bindTransformFeedback: WebGL2RenderingContext['bindTransformFeedback'];
    activeTexture: WebGL2RenderingContext['activeTexture'];
    bindTexture: WebGL2RenderingContext['bindTexture'];
    bindSampler: WebGL2RenderingContext['bindSampler'];
    enable: WebGL2RenderingContext['enable'];
    disable: WebGL2RenderingContext['disable'];
    blendEquation: WebGL2RenderingContext['blendEquation'];
    blendEquationSeparate: WebGL2RenderingContext['blendEquationSeparate'];
    blendFunc: WebGL2RenderingContext['blendFunc'];
    blendFuncSeparate: WebGL2RenderingContext['blendFuncSeparate'];
    blendColor: WebGL2RenderingContext['blendColor'];
    cullFace: WebGL2RenderingContext['cullFace'];
    frontFace: WebGL2RenderingContext['frontFace'];
    depthFunc: WebGL2RenderingContext['depthFunc'];
    depthMask: WebGL2RenderingContext['depthMask'];
    colorMask: WebGL2RenderingContext['colorMask'];
    stencilFunc: WebGL2RenderingContext['stencilFunc'];
    stencilFuncSeparate: WebGL2RenderingContext['stencilFuncSeparate'];
    stencilOp: WebGL2RenderingContext['stencilOp'];
    stencilOpSeparate: WebGL2RenderingContext['stencilOpSeparate'];
    stencilMask: WebGL2RenderingContext['stencilMask'];
    stencilMaskSeparate: WebGL2RenderingContext['stencilMaskSeparate'];
    clearColor: WebGL2RenderingContext['clearColor'];
    clearDepth: WebGL2RenderingContext['clearDepth'];
    clearStencil: WebGL2RenderingContext['clearStencil'];
    viewport: WebGL2RenderingContext['viewport'];
    scissor: WebGL2RenderingContext['scissor'];
    polygonOffset: WebGL2RenderingContext['polygonOffset'];
    pixelStorei: WebGL2RenderingContext['pixelStorei'];
    deleteBuffer: WebGL2RenderingContext['deleteBuffer'];
    deleteTexture: WebGL2RenderingContext['deleteTexture'];
    deleteFramebuffer: WebGL2RenderingContext['deleteFramebuffer'];
    deleteVertexArray: WebGL2RenderingContext['deleteVertexArray'];
    deleteTransformFeedback: WebGL2RenderingContext['deleteTransformFeedback'];
    deleteSampler: WebGL2RenderingContext['deleteSampler'];
}

const WRAPPED: ReadonlyArray<keyof Originals> = [
    'useProgram', 'bindVertexArray', 'bindBuffer', 'bindBufferBase', 'bindBufferRange',
    'bindFramebuffer', 'bindTransformFeedback', 'activeTexture', 'bindTexture', 'bindSampler',
    'enable', 'disable', 'blendEquation', 'blendEquationSeparate', 'blendFunc', 'blendFuncSeparate',
    'blendColor', 'cullFace', 'frontFace', 'depthFunc', 'depthMask', 'colorMask', 'stencilFunc',
    'stencilFuncSeparate', 'stencilOp', 'stencilOpSeparate', 'stencilMask', 'stencilMaskSeparate',
    'clearColor', 'clearDepth', 'clearStencil', 'viewport', 'scissor', 'polygonOffset', 'pixelStorei',
    'deleteBuffer', 'deleteTexture', 'deleteFramebuffer', 'deleteVertexArray',
    'deleteTransformFeedback', 'deleteSampler',
];

export class GlStateMirror {
    /** Installs the mirror on `gl` once; later calls return the same instance. */
    static install(gl: WebGL2RenderingContext): GlStateMirror {
        const existing = (gl as any)[MIRROR_KEY] as GlStateMirror | undefined;
        if (existing) return existing;
        const mirror = new GlStateMirror(gl);
        Object.defineProperty(gl, MIRROR_KEY, { value: mirror });
        return mirror;
    }

    readonly gl: WebGL2RenderingContext;
    readonly maxTextureUnits: number;
    readonly maxUniformBindings: number;

    // Group table. A group is one unit of state restored by one GL call.
    private readonly _kind: Uint8Array;
    private readonly _param: Int32Array;       // cap / target / pname / unit / index
    private readonly _slot: Int32Array;        // first value slot
    private readonly _count: Uint8Array;       // value slots in the group

    // Current physical values and the values saved at their first change. A slot
    // holds either a GL object (binding groups, slot 0) or a number.
    private readonly _curObj: any[];
    private readonly _savedObj: any[];
    private readonly _curNum: Float64Array;
    private readonly _savedNum: Float64Array;
    private readonly _isObj: Uint8Array;
    private readonly _dirty: Uint8Array;
    private readonly _dirtyList: Int32Array;
    private _dirtyCount = 0;
    private _recording = false;

    // Group ids of the singleton groups.
    private readonly _gProgram: number;
    private readonly _gVao: number;
    private readonly _gDrawFbo: number;
    private readonly _gReadFbo: number;
    private readonly _gTf: number;
    private readonly _gActiveTexture: number;
    private readonly _gBlendEquation: number;
    private readonly _gBlendFunc: number;
    private readonly _gBlendColor: number;
    private readonly _gCullFace: number;
    private readonly _gFrontFace: number;
    private readonly _gDepthFunc: number;
    private readonly _gDepthMask: number;
    private readonly _gColorMask: number;
    private readonly _gStencilFuncFront: number;
    private readonly _gStencilFuncBack: number;
    private readonly _gStencilOpFront: number;
    private readonly _gStencilOpBack: number;
    private readonly _gStencilMaskFront: number;
    private readonly _gStencilMaskBack: number;
    private readonly _gClearColor: number;
    private readonly _gClearDepth: number;
    private readonly _gClearStencil: number;
    private readonly _gViewport: number;
    private readonly _gScissor: number;
    private readonly _gPolygonOffset: number;
    // Keyed groups.
    private readonly _gBuffer = new Map<number, number>();
    private readonly _gCap = new Map<number, number>();
    private readonly _gPixelStore = new Map<number, number>();
    private readonly _gTextureBase: number;       // + unit * TEXTURE_TARGETS.length + targetIndex
    private readonly _gSamplerBase: number;       // + unit
    private readonly _gUniformBase: number;       // + index
    private readonly _textureTargetIndex = new Map<number, number>();
    private readonly _gUniformGeneric: number;

    private readonly _o: Originals;

    private constructor(gl: WebGL2RenderingContext) {
        this.gl = gl;
        this.maxTextureUnits = gl.getParameter(GL.MAX_COMBINED_TEXTURE_IMAGE_UNITS) as number;
        this.maxUniformBindings = gl.getParameter(GL.MAX_UNIFORM_BUFFER_BINDINGS) as number;

        const kinds: number[] = [], params: number[] = [], slots: number[] = [], counts: number[] = [];
        let nextSlot = 0;
        const add = (kind: Kind, param: number, count: number): number => {
            kinds.push(kind); params.push(param); slots.push(nextSlot); counts.push(count);
            nextSlot += count;
            return kinds.length - 1;
        };
        this._gProgram = add(Kind.Program, 0, 1);
        this._gVao = add(Kind.Vao, 0, 1);
        for (const [target] of BUFFER_TARGETS) this._gBuffer.set(target, add(Kind.Buffer, target, 1));
        this._gDrawFbo = add(Kind.Framebuffer, GL.DRAW_FRAMEBUFFER, 1);
        this._gReadFbo = add(Kind.Framebuffer, GL.READ_FRAMEBUFFER, 1);
        this._gTf = add(Kind.TransformFeedback, 0, 1);
        this._gActiveTexture = add(Kind.ActiveTexture, 0, 1);
        for (const cap of CAPS) this._gCap.set(cap, add(Kind.Cap, cap, 1));
        this._gBlendEquation = add(Kind.BlendEquation, 0, 2);
        this._gBlendFunc = add(Kind.BlendFunc, 0, 4);
        this._gBlendColor = add(Kind.BlendColor, 0, 4);
        this._gCullFace = add(Kind.CullFace, 0, 1);
        this._gFrontFace = add(Kind.FrontFace, 0, 1);
        this._gDepthFunc = add(Kind.DepthFunc, 0, 1);
        this._gDepthMask = add(Kind.DepthMask, 0, 1);
        this._gColorMask = add(Kind.ColorMask, 0, 4);
        this._gStencilFuncFront = add(Kind.StencilFunc, GL.FRONT, 3);
        this._gStencilFuncBack = add(Kind.StencilFunc, GL.BACK, 3);
        this._gStencilOpFront = add(Kind.StencilOp, GL.FRONT, 3);
        this._gStencilOpBack = add(Kind.StencilOp, GL.BACK, 3);
        this._gStencilMaskFront = add(Kind.StencilMask, GL.FRONT, 1);
        this._gStencilMaskBack = add(Kind.StencilMask, GL.BACK, 1);
        this._gClearColor = add(Kind.ClearColor, 0, 4);
        this._gClearDepth = add(Kind.ClearDepth, 0, 1);
        this._gClearStencil = add(Kind.ClearStencil, 0, 1);
        this._gViewport = add(Kind.Viewport, 0, 4);
        this._gScissor = add(Kind.Scissor, 0, 4);
        this._gPolygonOffset = add(Kind.PolygonOffset, 0, 2);
        for (const pname of PIXEL_STORE) this._gPixelStore.set(pname, add(Kind.PixelStore, pname, 1));
        this._gUniformGeneric = this._gBuffer.get(GL.UNIFORM_BUFFER)!;
        TEXTURE_TARGETS.forEach(([target], i) => this._textureTargetIndex.set(target, i));
        this._gTextureBase = kinds.length;
        for (let unit = 0; unit < this.maxTextureUnits; unit++)
            for (const [target] of TEXTURE_TARGETS) add(Kind.Texture, unit * 0x10000 + target, 1);
        this._gSamplerBase = kinds.length;
        for (let unit = 0; unit < this.maxTextureUnits; unit++) add(Kind.Sampler, unit, 1);
        this._gUniformBase = kinds.length;
        for (let i = 0; i < this.maxUniformBindings; i++) add(Kind.UniformIndexed, i, 3);

        const n = kinds.length;
        this._kind = Uint8Array.from(kinds);
        this._param = Int32Array.from(params);
        this._slot = Int32Array.from(slots);
        this._count = Uint8Array.from(counts);
        this._curObj = new Array(nextSlot).fill(null);
        this._savedObj = new Array(nextSlot).fill(null);
        this._curNum = new Float64Array(nextSlot);
        this._savedNum = new Float64Array(nextSlot);
        this._isObj = new Uint8Array(nextSlot);
        for (let g = 0; g < n; g++) {
            switch (kinds[g] as Kind) {
            case Kind.Program: case Kind.Vao: case Kind.Buffer: case Kind.Framebuffer:
            case Kind.TransformFeedback: case Kind.Texture: case Kind.Sampler: case Kind.UniformIndexed:
                this._isObj[slots[g]] = 1;
            }
        }
        this._dirty = new Uint8Array(n);
        this._dirtyList = new Int32Array(n);

        const o = {} as Originals;
        for (const name of WRAPPED) (o as any)[name] = (gl as any)[name];
        this._o = o;

        this._snapshot();
        this._wrap();
    }

    /** The active texture unit index (ACTIVE_TEXTURE - TEXTURE0). Hot. */
    get activeUnit(): number {
        return this._unit();
    }

    /** The current viewport width (physical pixels). Hot. */
    get viewportWidth(): number {
        return this._curNum[this._slot[this._gViewport] + 2];
    }

    /** The current viewport height (physical pixels). Hot. */
    get viewportHeight(): number {
        return this._curNum[this._slot[this._gViewport] + 3];
    }

    /** True between begin() and end(). */
    get recording(): boolean {
        return this._recording;
    }

    /** Starts recording: the first change of every state group saves its value. */
    begin(): void {
        if (this._recording) throw new Error('GlStateMirror: begin() while recording');
        this._recording = true;
        this._dirtyCount = 0;
    }

    /** Stops recording and restores every group changed since begin(). */
    end(): void {
        if (!this._recording) throw new Error('GlStateMirror: end() without begin()');
        // Stop first: the restore calls below go through the originals, but the
        // mirror values must be rewritten without saving again.
        this._recording = false;
        const list = this._dirtyList, dirty = this._dirty;
        // Texture bindings switch the active unit: restore them first, then put the
        // unit back; a changed ActiveTexture group is restored in the second pass.
        const activeSlot = this._slot[this._gActiveTexture];
        const active = this._curNum[activeSlot];
        let unitSwitched = false;
        for (let i = 0; i < this._dirtyCount; i++) {
            const g = list[i];
            if (this._kind[g] === Kind.Texture) { this._restore(g); unitSwitched = true; }
        }
        if (unitSwitched) {
            this._o.activeTexture.call(this.gl, active);
            this._curNum[activeSlot] = active;
        }
        for (let i = 0; i < this._dirtyCount; i++) {
            const g = list[i];
            if (this._kind[g] !== Kind.Texture) this._restore(g);
            dirty[g] = 0;
        }
        this._dirtyCount = 0;
    }

    /** Mirrored values of a getParameter query; texture/sampler bindings take the
     *  unit in `unit`. Cold: allocates; for tests and diagnostics. */
    values(pname: number, unit = 0): any[] | undefined {
        return this._groupValues(this._groupForQuery(pname, unit));
    }

    /** Mirrored [buffer, offset, size] of an indexed UNIFORM_BUFFER binding. Cold. */
    uniformBinding(index: number): any[] | undefined {
        return index >= 0 && index < this.maxUniformBindings
            ? this._groupValues(this._gUniformBase + index) : undefined;
    }

    private _groupValues(g: number): any[] | undefined {
        if (g < 0) return undefined;
        const s = this._slot[g], out: any[] = [];
        for (let i = 0; i < this._count[g]; i++) out.push(this._isObj[s + i] ? this._curObj[s + i] : this._curNum[s + i]);
        return out;
    }

    // --- recording -----------------------------------------------------------

    private _touch(g: number): void {
        if (!this._recording || this._dirty[g]) return;
        this._dirty[g] = 1;
        this._dirtyList[this._dirtyCount++] = g;
        const s = this._slot[g], c = this._count[g];
        for (let i = 0; i < c; i++) {
            this._savedObj[s + i] = this._curObj[s + i];
            this._savedNum[s + i] = this._curNum[s + i];
        }
    }

    private _setObj(g: number, v: unknown): void {
        this._touch(g);
        this._curObj[this._slot[g]] = v;
    }

    private _setUbo(g: number, b: unknown, offset: number, size: number): void {
        this._touch(g);
        const s = this._slot[g];
        this._curObj[s] = b; this._curNum[s + 1] = offset; this._curNum[s + 2] = size;
    }

    private _setN1(g: number, a: number): void {
        this._touch(g);
        this._curNum[this._slot[g]] = a;
    }

    private _setN2(g: number, a: number, b: number): void {
        this._touch(g);
        const s = this._slot[g], v = this._curNum;
        v[s] = a; v[s + 1] = b;
    }

    private _setN3(g: number, a: number, b: number, c: number): void {
        this._touch(g);
        const s = this._slot[g], v = this._curNum;
        v[s] = a; v[s + 1] = b; v[s + 2] = c;
    }

    private _setN4(g: number, a: number, b: number, c: number, d: number): void {
        this._touch(g);
        const s = this._slot[g], v = this._curNum;
        v[s] = a; v[s + 1] = b; v[s + 2] = c; v[s + 3] = d;
    }

    private _unit(): number {
        return this._curNum[this._slot[this._gActiveTexture]] - GL.TEXTURE0;
    }

    // Clears every binding of a deleted object (GL unbinds it implicitly).
    private _forget(obj: unknown, kind: Kind): void {
        if (obj === null || obj === undefined) return;
        const n = this._kind.length;
        for (let g = 0; g < n; g++) {
            if (this._kind[g] !== kind) continue;
            const s = this._slot[g];
            if (this._curObj[s] === obj) {
                this._touch(g);
                this._curObj[s] = null;
                if (kind === Kind.UniformIndexed) { this._curNum[s + 1] = 0; this._curNum[s + 2] = 0; }
            }
            // A saved binding of a deleted object restores to null, as GL unbound it.
            if (this._dirty[g] && this._savedObj[s] === obj) {
                this._savedObj[s] = null;
                if (kind === Kind.UniformIndexed) { this._savedNum[s + 1] = 0; this._savedNum[s + 2] = 0; }
            }
        }
    }

    // --- restore -------------------------------------------------------------

    private _restore(g: number): void {
        const gl = this.gl, o = this._o, s = this._slot[g], p = this._param[g];
        const ob = this._savedObj, v = this._savedNum;
        for (let i = 0; i < this._count[g]; i++) {
            this._curObj[s + i] = ob[s + i];
            this._curNum[s + i] = v[s + i];
        }
        switch (this._kind[g] as Kind) {
        case Kind.Program: o.useProgram.call(gl, ob[s]); break;
        case Kind.Vao: o.bindVertexArray.call(gl, ob[s]); break;
        case Kind.Buffer: o.bindBuffer.call(gl, p, ob[s]); break;
        case Kind.Framebuffer: o.bindFramebuffer.call(gl, p, ob[s]); break;
        case Kind.TransformFeedback: o.bindTransformFeedback.call(gl, GL.TRANSFORM_FEEDBACK, ob[s]); break;
        case Kind.ActiveTexture: o.activeTexture.call(gl, v[s]); break;
        case Kind.Cap: if (v[s]) o.enable.call(gl, p); else o.disable.call(gl, p); break;
        case Kind.BlendEquation: o.blendEquationSeparate.call(gl, v[s], v[s + 1]); break;
        case Kind.BlendFunc: o.blendFuncSeparate.call(gl, v[s], v[s + 1], v[s + 2], v[s + 3]); break;
        case Kind.BlendColor: o.blendColor.call(gl, v[s], v[s + 1], v[s + 2], v[s + 3]); break;
        case Kind.CullFace: o.cullFace.call(gl, v[s]); break;
        case Kind.FrontFace: o.frontFace.call(gl, v[s]); break;
        case Kind.DepthFunc: o.depthFunc.call(gl, v[s]); break;
        case Kind.DepthMask: o.depthMask.call(gl, v[s] !== 0); break;
        case Kind.ColorMask: o.colorMask.call(gl, v[s] !== 0, v[s + 1] !== 0, v[s + 2] !== 0, v[s + 3] !== 0); break;
        case Kind.StencilFunc: o.stencilFuncSeparate.call(gl, p, v[s], v[s + 1], v[s + 2]); break;
        case Kind.StencilOp: o.stencilOpSeparate.call(gl, p, v[s], v[s + 1], v[s + 2]); break;
        case Kind.StencilMask: o.stencilMaskSeparate.call(gl, p, v[s]); break;
        case Kind.ClearColor: o.clearColor.call(gl, v[s], v[s + 1], v[s + 2], v[s + 3]); break;
        case Kind.ClearDepth: o.clearDepth.call(gl, v[s]); break;
        case Kind.ClearStencil: o.clearStencil.call(gl, v[s]); break;
        case Kind.Viewport: o.viewport.call(gl, v[s], v[s + 1], v[s + 2], v[s + 3]); break;
        case Kind.Scissor: o.scissor.call(gl, v[s], v[s + 1], v[s + 2], v[s + 3]); break;
        case Kind.PolygonOffset: o.polygonOffset.call(gl, v[s], v[s + 1]); break;
        case Kind.PixelStore: o.pixelStorei.call(gl, p, v[s]); break;
        case Kind.Texture: {
            // The live unit is restored afterwards (end() orders Texture groups first).
            const unit = p >>> 16, target = p & 0xFFFF;
            o.activeTexture.call(gl, GL.TEXTURE0 + unit);
            this._curNum[this._slot[this._gActiveTexture]] = GL.TEXTURE0 + unit;
            o.bindTexture.call(gl, target, ob[s]);
            break;
        }
        case Kind.Sampler: o.bindSampler.call(gl, p, ob[s]); break;
        case Kind.UniformIndexed: {
            // bindBufferBase/Range also rebinds the generic UNIFORM_BUFFER: put back
            // its mirrored value (already restored if its own group was dirty and
            // came first; restored later otherwise).
            if (ob[s] && v[s + 2] > 0) o.bindBufferRange.call(gl, GL.UNIFORM_BUFFER, p, ob[s], v[s + 1], v[s + 2]);
            else o.bindBufferBase.call(gl, GL.UNIFORM_BUFFER, p, ob[s]);
            o.bindBuffer.call(gl, GL.UNIFORM_BUFFER, this._curObj[this._slot[this._gUniformGeneric]]);
            break;
        }
        }
    }

    // --- wrappers ------------------------------------------------------------

    private _wrap(): void {
        const gl = this.gl as any, o = this._o, m = this;
        const gProgram = this._gProgram, gVao = this._gVao, gTf = this._gTf;
        const gDraw = this._gDrawFbo, gRead = this._gReadFbo, gActive = this._gActiveTexture;
        const gUniformGeneric = this._gUniformGeneric;
        const gTfGeneric = this._gBuffer.get(GL.TRANSFORM_FEEDBACK_BUFFER)!;
        const nTargets = TEXTURE_TARGETS.length;

        gl.useProgram = function (p: WebGLProgram | null): void {
            m._setObj(gProgram, p); o.useProgram.call(gl, p);
        };
        gl.bindVertexArray = function (v: WebGLVertexArrayObject | null): void {
            m._setObj(gVao, v); o.bindVertexArray.call(gl, v);
        };
        gl.bindBuffer = function (target: number, b: WebGLBuffer | null): void {
            const g = m._gBuffer.get(target);
            if (g !== undefined) m._setObj(g, b);
            o.bindBuffer.call(gl, target, b);
        };
        gl.bindBufferBase = function (target: number, index: number, b: WebGLBuffer | null): void {
            if (target === GL.UNIFORM_BUFFER) {
                m._setUbo(m._gUniformBase + index, b, 0, 0);
                m._setObj(gUniformGeneric, b);
            } else if (target === GL.TRANSFORM_FEEDBACK_BUFFER) {
                m._setObj(gTfGeneric, b);
            }
            o.bindBufferBase.call(gl, target, index, b);
        };
        gl.bindBufferRange = function (target: number, index: number, b: WebGLBuffer | null, offset: number, size: number): void {
            if (target === GL.UNIFORM_BUFFER) {
                m._setUbo(m._gUniformBase + index, b, offset, size);
                m._setObj(gUniformGeneric, b);
            } else if (target === GL.TRANSFORM_FEEDBACK_BUFFER) {
                m._setObj(gTfGeneric, b);
            }
            o.bindBufferRange.call(gl, target, index, b, offset, size);
        };
        gl.bindFramebuffer = function (target: number, f: WebGLFramebuffer | null): void {
            if (target === GL.FRAMEBUFFER || target === GL.DRAW_FRAMEBUFFER) m._setObj(gDraw, f);
            if (target === GL.FRAMEBUFFER || target === GL.READ_FRAMEBUFFER) m._setObj(gRead, f);
            o.bindFramebuffer.call(gl, target, f);
        };
        gl.bindTransformFeedback = function (target: number, tf: WebGLTransformFeedback | null): void {
            m._setObj(gTf, tf); o.bindTransformFeedback.call(gl, target, tf);
        };
        gl.activeTexture = function (unit: number): void {
            m._setN1(gActive, unit); o.activeTexture.call(gl, unit);
        };
        gl.bindTexture = function (target: number, t: WebGLTexture | null): void {
            const ti = m._textureTargetIndex.get(target);
            if (ti !== undefined) m._setObj(m._gTextureBase + m._unit() * nTargets + ti, t);
            o.bindTexture.call(gl, target, t);
        };
        gl.bindSampler = function (unit: number, s: WebGLSampler | null): void {
            m._setObj(m._gSamplerBase + unit, s); o.bindSampler.call(gl, unit, s);
        };
        gl.enable = function (cap: number): void {
            const g = m._gCap.get(cap);
            if (g !== undefined) m._setN1(g, 1);
            o.enable.call(gl, cap);
        };
        gl.disable = function (cap: number): void {
            const g = m._gCap.get(cap);
            if (g !== undefined) m._setN1(g, 0);
            o.disable.call(gl, cap);
        };
        gl.blendEquation = function (mode: number): void {
            m._setN2(m._gBlendEquation, mode, mode); o.blendEquation.call(gl, mode);
        };
        gl.blendEquationSeparate = function (rgb: number, a: number): void {
            m._setN2(m._gBlendEquation, rgb, a); o.blendEquationSeparate.call(gl, rgb, a);
        };
        gl.blendFunc = function (src: number, dst: number): void {
            m._setN4(m._gBlendFunc, src, dst, src, dst); o.blendFunc.call(gl, src, dst);
        };
        gl.blendFuncSeparate = function (sr: number, dr: number, sa: number, da: number): void {
            m._setN4(m._gBlendFunc, sr, dr, sa, da); o.blendFuncSeparate.call(gl, sr, dr, sa, da);
        };
        gl.blendColor = function (r: number, g: number, b: number, a: number): void {
            m._setN4(m._gBlendColor, r, g, b, a); o.blendColor.call(gl, r, g, b, a);
        };
        gl.cullFace = function (mode: number): void {
            m._setN1(m._gCullFace, mode); o.cullFace.call(gl, mode);
        };
        gl.frontFace = function (mode: number): void {
            m._setN1(m._gFrontFace, mode); o.frontFace.call(gl, mode);
        };
        gl.depthFunc = function (f: number): void {
            m._setN1(m._gDepthFunc, f); o.depthFunc.call(gl, f);
        };
        gl.depthMask = function (flag: boolean): void {
            m._setN1(m._gDepthMask, flag ? 1 : 0); o.depthMask.call(gl, flag);
        };
        gl.colorMask = function (r: boolean, g: boolean, b: boolean, a: boolean): void {
            m._setN4(m._gColorMask, r ? 1 : 0, g ? 1 : 0, b ? 1 : 0, a ? 1 : 0); o.colorMask.call(gl, r, g, b, a);
        };
        gl.stencilFunc = function (f: number, ref: number, mask: number): void {
            m._setN3(m._gStencilFuncFront, f, ref, mask);
            m._setN3(m._gStencilFuncBack, f, ref, mask);
            o.stencilFunc.call(gl, f, ref, mask);
        };
        gl.stencilFuncSeparate = function (face: number, f: number, ref: number, mask: number): void {
            if (face !== GL.BACK) m._setN3(m._gStencilFuncFront, f, ref, mask);
            if (face !== GL.FRONT) m._setN3(m._gStencilFuncBack, f, ref, mask);
            o.stencilFuncSeparate.call(gl, face, f, ref, mask);
        };
        gl.stencilOp = function (fail: number, zfail: number, zpass: number): void {
            m._setN3(m._gStencilOpFront, fail, zfail, zpass);
            m._setN3(m._gStencilOpBack, fail, zfail, zpass);
            o.stencilOp.call(gl, fail, zfail, zpass);
        };
        gl.stencilOpSeparate = function (face: number, fail: number, zfail: number, zpass: number): void {
            if (face !== GL.BACK) m._setN3(m._gStencilOpFront, fail, zfail, zpass);
            if (face !== GL.FRONT) m._setN3(m._gStencilOpBack, fail, zfail, zpass);
            o.stencilOpSeparate.call(gl, face, fail, zfail, zpass);
        };
        gl.stencilMask = function (mask: number): void {
            m._setN1(m._gStencilMaskFront, mask);
            m._setN1(m._gStencilMaskBack, mask);
            o.stencilMask.call(gl, mask);
        };
        gl.stencilMaskSeparate = function (face: number, mask: number): void {
            if (face !== GL.BACK) m._setN1(m._gStencilMaskFront, mask);
            if (face !== GL.FRONT) m._setN1(m._gStencilMaskBack, mask);
            o.stencilMaskSeparate.call(gl, face, mask);
        };
        gl.clearColor = function (r: number, g: number, b: number, a: number): void {
            m._setN4(m._gClearColor, r, g, b, a); o.clearColor.call(gl, r, g, b, a);
        };
        gl.clearDepth = function (d: number): void {
            m._setN1(m._gClearDepth, d); o.clearDepth.call(gl, d);
        };
        gl.clearStencil = function (s: number): void {
            m._setN1(m._gClearStencil, s); o.clearStencil.call(gl, s);
        };
        gl.viewport = function (x: number, y: number, w: number, h: number): void {
            m._setN4(m._gViewport, x, y, w, h); o.viewport.call(gl, x, y, w, h);
        };
        gl.scissor = function (x: number, y: number, w: number, h: number): void {
            m._setN4(m._gScissor, x, y, w, h); o.scissor.call(gl, x, y, w, h);
        };
        gl.polygonOffset = function (factor: number, units: number): void {
            m._setN2(m._gPolygonOffset, factor, units); o.polygonOffset.call(gl, factor, units);
        };
        gl.pixelStorei = function (pname: number, param: number | boolean): void {
            const g = m._gPixelStore.get(pname);
            if (g !== undefined) m._setN1(g, typeof param === 'boolean' ? (param ? 1 : 0) : param);
            o.pixelStorei.call(gl, pname, param as number);
        };
        gl.deleteBuffer = function (b: WebGLBuffer | null): void {
            m._forget(b, Kind.Buffer); m._forget(b, Kind.UniformIndexed); o.deleteBuffer.call(gl, b);
        };
        gl.deleteTexture = function (t: WebGLTexture | null): void {
            m._forget(t, Kind.Texture); o.deleteTexture.call(gl, t);
        };
        gl.deleteFramebuffer = function (f: WebGLFramebuffer | null): void {
            m._forget(f, Kind.Framebuffer); o.deleteFramebuffer.call(gl, f);
        };
        gl.deleteVertexArray = function (v: WebGLVertexArrayObject | null): void {
            m._forget(v, Kind.Vao); o.deleteVertexArray.call(gl, v);
        };
        gl.deleteTransformFeedback = function (tf: WebGLTransformFeedback | null): void {
            m._forget(tf, Kind.TransformFeedback); o.deleteTransformFeedback.call(gl, tf);
        };
        gl.deleteSampler = function (s: WebGLSampler | null): void {
            m._forget(s, Kind.Sampler); o.deleteSampler.call(gl, s);
        };
    }

    // --- cold snapshot (install only; allocates) ------------------------------

    private _snapshot(): void {
        const gl = this.gl;
        const put = (g: number, values: ArrayLike<any>): void => {
            const s = this._slot[g];
            for (let i = 0; i < this._count[g]; i++) {
                const v = values[i];
                if (this._isObj[s + i]) this._curObj[s + i] = v;
                else this._curNum[s + i] = typeof v === 'boolean' ? (v ? 1 : 0) : v;
            }
        };
        const q = (pname: number): any => gl.getParameter(pname);
        put(this._gProgram, [q(GL.CURRENT_PROGRAM)]);
        put(this._gVao, [q(GL.VERTEX_ARRAY_BINDING)]);
        for (const [target, binding] of BUFFER_TARGETS) put(this._gBuffer.get(target)!, [q(binding)]);
        put(this._gDrawFbo, [q(GL.DRAW_FRAMEBUFFER_BINDING)]);
        put(this._gReadFbo, [q(GL.READ_FRAMEBUFFER_BINDING)]);
        put(this._gTf, [q(GL.TRANSFORM_FEEDBACK_BINDING)]);
        const active = q(GL.ACTIVE_TEXTURE) as number;
        put(this._gActiveTexture, [active]);
        for (const cap of CAPS) put(this._gCap.get(cap)!, [gl.isEnabled(cap)]);
        put(this._gBlendEquation, [q(GL.BLEND_EQUATION_RGB), q(GL.BLEND_EQUATION_ALPHA)]);
        put(this._gBlendFunc, [q(GL.BLEND_SRC_RGB), q(GL.BLEND_DST_RGB), q(GL.BLEND_SRC_ALPHA), q(GL.BLEND_DST_ALPHA)]);
        put(this._gBlendColor, q(GL.BLEND_COLOR));
        put(this._gCullFace, [q(GL.CULL_FACE_MODE)]);
        put(this._gFrontFace, [q(GL.FRONT_FACE)]);
        put(this._gDepthFunc, [q(GL.DEPTH_FUNC)]);
        put(this._gDepthMask, [q(GL.DEPTH_WRITEMASK)]);
        put(this._gColorMask, q(GL.COLOR_WRITEMASK));
        put(this._gStencilFuncFront, [q(GL.STENCIL_FUNC), q(GL.STENCIL_REF), q(GL.STENCIL_VALUE_MASK)]);
        put(this._gStencilFuncBack, [q(GL.STENCIL_BACK_FUNC), q(GL.STENCIL_BACK_REF), q(GL.STENCIL_BACK_VALUE_MASK)]);
        put(this._gStencilOpFront, [q(GL.STENCIL_FAIL), q(GL.STENCIL_PASS_DEPTH_FAIL), q(GL.STENCIL_PASS_DEPTH_PASS)]);
        put(this._gStencilOpBack, [q(GL.STENCIL_BACK_FAIL), q(GL.STENCIL_BACK_PASS_DEPTH_FAIL), q(GL.STENCIL_BACK_PASS_DEPTH_PASS)]);
        put(this._gStencilMaskFront, [q(GL.STENCIL_WRITEMASK)]);
        put(this._gStencilMaskBack, [q(GL.STENCIL_BACK_WRITEMASK)]);
        put(this._gClearColor, q(GL.COLOR_CLEAR_VALUE));
        put(this._gClearDepth, [q(GL.DEPTH_CLEAR_VALUE)]);
        put(this._gClearStencil, [q(GL.STENCIL_CLEAR_VALUE)]);
        put(this._gViewport, q(GL.VIEWPORT));
        put(this._gScissor, q(GL.SCISSOR_BOX));
        put(this._gPolygonOffset, [q(GL.POLYGON_OFFSET_FACTOR), q(GL.POLYGON_OFFSET_UNITS)]);
        for (const pname of PIXEL_STORE) {
            const v = q(pname);
            put(this._gPixelStore.get(pname)!, [typeof v === 'boolean' ? (v ? 1 : 0) : v]);
        }
        // Per-unit bindings are read by switching the unit, then the unit is put back.
        for (let unit = 0; unit < this.maxTextureUnits; unit++) {
            this._o.activeTexture.call(gl, GL.TEXTURE0 + unit);
            TEXTURE_TARGETS.forEach(([, binding], ti) =>
                put(this._gTextureBase + unit * TEXTURE_TARGETS.length + ti, [q(binding)]));
            put(this._gSamplerBase + unit, [q(GL.SAMPLER_BINDING)]);
        }
        this._o.activeTexture.call(gl, active);
        for (let i = 0; i < this.maxUniformBindings; i++) {
            put(this._gUniformBase + i, [
                gl.getIndexedParameter(GL.UNIFORM_BUFFER_BINDING, i),
                gl.getIndexedParameter(GL.UNIFORM_BUFFER_START, i),
                gl.getIndexedParameter(GL.UNIFORM_BUFFER_SIZE, i),
            ]);
        }
    }

    // --- queries (tests/diagnostics; cold) ------------------------------------

    private _groupForQuery(pname: number, index: number): number {
        switch (pname) {
        case GL.CURRENT_PROGRAM: return this._gProgram;
        case GL.VERTEX_ARRAY_BINDING: return this._gVao;
        case GL.DRAW_FRAMEBUFFER_BINDING: return this._gDrawFbo;
        case GL.READ_FRAMEBUFFER_BINDING: return this._gReadFbo;
        case GL.TRANSFORM_FEEDBACK_BINDING: return this._gTf;
        case GL.ACTIVE_TEXTURE: return this._gActiveTexture;
        case GL.VIEWPORT: return this._gViewport;
        case GL.SCISSOR_BOX: return this._gScissor;
        case GL.COLOR_WRITEMASK: return this._gColorMask;
        case GL.DEPTH_WRITEMASK: return this._gDepthMask;
        case GL.DEPTH_FUNC: return this._gDepthFunc;
        case GL.BLEND_EQUATION_RGB: return this._gBlendEquation;
        case GL.BLEND_SRC_RGB: return this._gBlendFunc;
        case GL.BLEND_COLOR: return this._gBlendColor;
        case GL.CULL_FACE_MODE: return this._gCullFace;
        case GL.FRONT_FACE: return this._gFrontFace;
        case GL.STENCIL_FUNC: return this._gStencilFuncFront;
        case GL.STENCIL_BACK_FUNC: return this._gStencilFuncBack;
        case GL.STENCIL_FAIL: return this._gStencilOpFront;
        case GL.STENCIL_BACK_FAIL: return this._gStencilOpBack;
        case GL.STENCIL_WRITEMASK: return this._gStencilMaskFront;
        case GL.STENCIL_BACK_WRITEMASK: return this._gStencilMaskBack;
        case GL.COLOR_CLEAR_VALUE: return this._gClearColor;
        case GL.DEPTH_CLEAR_VALUE: return this._gClearDepth;
        case GL.STENCIL_CLEAR_VALUE: return this._gClearStencil;
        case GL.POLYGON_OFFSET_FACTOR: return this._gPolygonOffset;
        case GL.SAMPLER_BINDING: return this._gSamplerBase + index;
        }
        for (const [target, binding] of BUFFER_TARGETS) if (binding === pname) return this._gBuffer.get(target)!;
        for (let ti = 0; ti < TEXTURE_TARGETS.length; ti++)
            if (TEXTURE_TARGETS[ti][1] === pname) return this._gTextureBase + index * TEXTURE_TARGETS.length + ti;
        const cap = this._gCap.get(pname);
        if (cap !== undefined) return cap;
        const ps = this._gPixelStore.get(pname);
        return ps !== undefined ? ps : -1;
    }
}
