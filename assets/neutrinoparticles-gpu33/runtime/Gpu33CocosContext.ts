// The GPU33 host for Cocos Creator 3 (#429 TDD §4): one per page.
//
// Owns the GL state mirror, the core module and its Context, the patches into
// the engine (command buffer draw, camera scope adapters), the frame driver and
// the phantom effect asset. Effects (GpuEffect) are drawn when the engine draws
// their phantom's input assembler, inside the camera scope the adapters keep.
//
// Every core call follows one failure protocol (R12): leftover GL operations are
// ended; a WASM abort disables the module for good, any other failure latches
// the effect. Disabling lets go of the engine (patches, listeners, samplers). A
// normal disable (script reload, lost context) disposes the core objects in a
// bracket; after an abort they are kept reachable forever instead: embind
// finalizes a collected handle by calling its native destructor, which would run
// in the dead module, outside any bracket.
//
// Only public engine API is touched (R13; @mangle renames even public members of
// device/command buffer/state cache classes). Exposed as globalThis.__gpu33Diag.
import {
    director, Director, gfx, renderer, assetManager, EffectAsset, Material,
    RenderingSubMesh, Vec3, Node, Layers,
} from 'cc';
import { BUILD } from 'cc/env';
import { GlStateMirror } from './GlStateMirror';
import { Gpu33StateChanger, Gpu33Phase } from './Gpu33StateChanger';
import { Gpu33Bracket } from './Gpu33Bracket';
import { enableCapabilities, Gpu33Capabilities } from './Gpu33Capabilities';
import { PatchRegistry } from './PatchRegistry';
import { findSceneRecordAdapter } from './StructuralSearch';
import { FrameDriver } from './FrameDriver';
import { GpuEffect, CoreModule, CoreObject } from './GpuEffect';
import { cameraSeesModel, cameraSeesUiBatch } from './CameraVisibility';
import { UiSubmission, watchUiVisibility } from './UiRoute';
import { PhantomRetirement } from './PhantomRetirement';
import { SamplerCache } from './SamplerCache';
import { endActiveOps } from './ActiveOps';
import { ScratchTarget } from './ScratchTarget';
// @ts-ignore -- the core UMD the extension synced next to this file: WebAssembly
// (default) or asm.js, chosen per project.
import NPGPU from './npgpu.umd.js';

type Camera = renderer.scene.Camera;
type Model = renderer.scene.Model;

const LABEL = 'NeutrinoGpu';
const PHANTOM_EFFECT_UUID = '13528dd0-b791-4d81-a28e-6a8dc9c3f96b';
// A build only packs what something references: the phantom effect lives in its
// own bundle (the extension's mounted runtime/phantom folder) and is loaded from it.
const PHANTOM_BUNDLE = 'neutrinoparticles-gpu33-phantom';
const PHANTOM_BUNDLE_PATH = 'Gpu33Phantom';
/** Techniques of Gpu33Phantom.effect: 3D (one transparent pass), 2D (no depth). */
const PHANTOM_TECHNIQUE_3D = 0;
const PHANTOM_TECHNIQUE_2D = 1;

export const diag = {
    installed: false,
    pipeline: '',
    scopeSource: '',
    discover: '',
    coreLoadMs: 0,
    draws: 0,
    noScope: 0,
    camerasCreated: 0,
    camerasLazy: 0,
    camerasEvicted: 0,
    preRenders: 0,
    drawFailures: 0,
    fatal: '',
    /** Set by a probe: count GL errors once per frame (getError stalls). */
    checkGlErrors: false,
    glErrors: 0,
};

const _up = new Vec3();
const _right = new Vec3();

// The camera renders `model` this frame unless the frustum culls it.
function cameraSees(cam: Camera, model: Model): boolean {
    return cameraSeesModel(cam.scene, cam.visibility, model.scene, model.node.layer, model.visFlags);
}

// The phantom model of an effect, and what owns its GPU resources.
export interface Phantom {
    model: Model;
    subMesh: RenderingSubMesh;
    material: Material;
}

// Only the core draws: no shadow, lightmap, light probe or reflection probe
// variant. The stock patches would also build a shader variant key on every UI
// commitModel.
class PhantomModel extends renderer.scene.Model {
    getMacroPatches(): null {
        return null;
    }
}

function destroyPhantomNow(p: Phantom): void {
    p.model.scene?.removeModel(p.model);
    director.root!.destroyModel(p.model);
    // It owns the vertex buffer.
    p.subMesh.destroy();
    p.material.destroy();
}

// A registered phantom: its effect, and the effect's UI submission (null: 3D).
interface PhantomEntry {
    effect: GpuEffect;
    ui: UiSubmission | null;
}

// Core handles of an aborted module, reachable for the page's lifetime (a module
// reloaded by the editor must not take them with it).
function keepForever(handles: unknown[]): void {
    const g = globalThis as any;
    if (!g.__gpu33Abandoned) g.__gpu33Abandoned = [];
    for (const h of handles) g.__gpu33Abandoned.push(h);
}

export class Gpu33CocosContext {
    private static _inst: Gpu33CocosContext | null = null;

    static instance(): Gpu33CocosContext {
        if (!Gpu33CocosContext._inst) Gpu33CocosContext._inst = new Gpu33CocosContext();
        return Gpu33CocosContext._inst;
    }

    /** A WASM abort: every further call into the core fails. */
    static isFatal(error: unknown): boolean {
        return typeof WebAssembly !== 'undefined' && error instanceof WebAssembly.RuntimeError;
    }

    npgpu: CoreModule | null = null;
    core: CoreObject | null = null;
    capabilities: Gpu33Capabilities | null = null;
    /** Why the module is off for good, empty while it works. */
    disabled = '';
    /** The core aborted: nothing may call it again, not even a destructor. */
    aborted = false;

    private _installed = false;
    private _gl: WebGL2RenderingContext | null = null;
    private _mirror: GlStateMirror | null = null;
    private _bracket: Gpu33Bracket | null = null;
    private _driver: FrameDriver | null = null;
    private _samplers: SamplerCache | null = null;
    private _scratch: ScratchTarget | null = null;
    // Render frames, counted at EVENT_BEFORE_RENDER: a sort pass runs once per
    // (effect, camera instance) and render frame.
    private _renderFrame = 0;
    private readonly _patches = new PatchRegistry();
    private readonly _phantoms = new Map<gfx.InputAssembler, PhantomEntry>();
    private readonly _effects: GpuEffect[] = [];
    // The phantom model of _effects[i], the input assembler it was registered by and
    // its UI submission (null: a 3D effect).
    private readonly _models: Model[] = [];
    private readonly _ias: gfx.InputAssembler[] = [];
    private readonly _uis: (UiSubmission | null)[] = [];
    // Phantoms a UI batch of this frame still holds: destroyed after the draw,
    // whatever happens to the host meanwhile.
    private readonly _retirement = new PhantomRetirement<Phantom>(destroyPhantomNow,
        (cb) => director.once(Director.EVENT_AFTER_DRAW, cb));
    // _cameraStale's effect index: set right before each use (no closure per effect).
    private _staleIndex = -1;
    // An instance created ahead of a draw lives while its camera can see the
    // phantom; one an actual draw created, while the camera lives (the draw
    // proved the camera renders it, whatever the visibility test says).
    private readonly _cameraStale = (camera: object, lazy: boolean): boolean => {
        const cam = camera as Camera;
        return cam.node === null || (!lazy && !this._sees(this._staleIndex, cam));
    };
    private _scope: Camera | null = null;
    private _customBootstrapped = false;
    private _ready: Promise<void> | null = null;
    private _effectAsset: EffectAsset | null = null;
    private _effectLoad: Promise<EffectAsset> | null = null;
    // Bumped by director.reset(): a phantom effect load started before it is dropped.
    private _effectGen = 0;
    private _pendingCameras = false;
    private _pipeline: any = null;
    private readonly _onContextLost = (): void => this._disable('the WebGL context was lost');
    private readonly _onCameraBegin = (cam: Camera): void => { this._scope = cam; };
    private readonly _onCameraEnd = (): void => { this._scope = null; };

    /** Installs the mirror and the engine hooks. False (logged once) when the platform is unsupported. */
    install(): boolean {
        if (this.disabled) return false;
        if (this._installed) return true;
        const root = director.root;
        const gl = root && (root.device as any).gl;
        if (!(typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext)) {
            this._disable('WebGL2 is required (native builds and WebGL1 are not supported)');
            return false;
        }
        // A script reload in the editor brings a new module: the old host lets go
        // of the engine first (its patches, listeners and samplers).
        const previous = (globalThis as any).__gpu33Host as Gpu33CocosContext | null | undefined;
        if (previous && previous !== this) previous._disable('replaced by a reloaded script');
        (globalThis as any).__gpu33Host = this;

        this._installed = true;
        this._gl = gl;
        // As early as possible: GL calls before it are not tracked (cold snapshot).
        this._mirror = GlStateMirror.install(gl);
        this._samplers = new SamplerCache(gl);
        gl.canvas.addEventListener('webglcontextlost', this._onContextLost);

        const cb = (root!.device as any).commandBuffer;
        const host = this;
        this._patches.patch(cb, 'draw', (origDraw) => function (this: unknown, info: any): void {
            origDraw.call(this, info);
            const entry = host._phantoms.get(info);
            if (entry) host._draw(entry.effect, entry.ui !== null);
        });

        diag.pipeline = root!.usesCustomPipeline ? 'custom' : 'legacy';
        if (!root!.usesCustomPipeline) {
            this._pipeline = root!.pipeline;
            this._pipeline.on('render-camera-begin', this._onCameraBegin);
            this._pipeline.on('render-camera-end', this._onCameraEnd);
            diag.scopeSource = 'legacy-events';
        } else {
            // The executor exists by the first command buffer begin() and its scene
            // pool is prefilled, so the first frame already has a camera scope.
            this._patches.patch(cb, 'begin', (origBegin) => function (this: unknown, a: unknown, b: unknown, c: unknown): void {
                if (!host._customBootstrapped) host._bootstrapCustom();
                origBegin.call(this, a, b, c);
            });
        }
        director.on(Director.EVENT_AFTER_UPDATE, this._flush, this);
        director.on(Director.EVENT_BEFORE_RENDER, this._prepareCameras, this);
        director.on(Director.EVENT_AFTER_DRAW, this._afterDraw, this);
        director.on(Director.EVENT_RESET, this._onReset, this);
        diag.installed = true;
        return true;
    }

    /** Resolves once the core is loaded and its Context exists. */
    ready(): Promise<void> {
        if (!this._ready) this._ready = this._load();
        return this._ready;
    }

    /** The phantom material effect: from its bundle in a build, by uuid in the editor and preview. */
    phantomEffect(): Promise<EffectAsset> {
        if (this._effectAsset) return Promise.resolve(this._effectAsset);
        if (!this._effectLoad) {
            const gen = this._effectGen;
            this._effectLoad = new Promise<EffectAsset>((resolve, reject) => {
                const done = (err: Error | null, asset: EffectAsset | null): void => {
                    if (gen !== this._effectGen) { reject(new Error('the game was reset')); return; }
                    if (err || !asset) { this._effectLoad = null; reject(err ?? new Error('no phantom effect')); return; }
                    this._effectAsset = asset;
                    resolve(asset);
                };
                if (!BUILD) {
                    assetManager.loadAny({ uuid: PHANTOM_EFFECT_UUID }, done);
                    return;
                }
                assetManager.loadBundle(PHANTOM_BUNDLE, (err: Error | null, bundle: any) => {
                    if (err) { done(new Error(`can't load the bundle '${PHANTOM_BUNDLE}': ${err.message}`), null); return; }
                    bundle.load(PHANTOM_BUNDLE_PATH, EffectAsset, done);
                });
            });
        }
        return this._effectLoad;
    }

    /**
     * Runs a cold core call (creation, restart, disposal) inside an Offscreen
     * bracket, under the failure protocol. Rethrows; throws at once when disabled.
     */
    offscreen<T>(call: () => T): T {
        if (this.disabled) throw new Error(this.disabled);
        const bracket = this._bracket!;
        bracket.open(Gpu33Phase.Offscreen);
        try {
            return call();
        } catch (e) {
            this._coreFailure(null, e);
            throw e;
        } finally {
            bracket.close();
        }
    }

    /**
     * A cold core call that touches no GL (effect parameters, counters), under the
     * failure protocol, without a bracket. Rethrows; throws at once when disabled.
     */
    control<T>(call: () => T): T {
        if (this.disabled) throw new Error(this.disabled);
        try {
            return call();
        } catch (e) {
            this._classify(e);
            throw e;
        }
    }

    /** Texture names of an export, under the failure protocol (no GL, no bracket). */
    textureNames(shaderText: string): string[] {
        if (this.disabled) throw new Error(this.disabled);
        return GpuEffect.textureNames(this.npgpu!, shaderText, (e, live, failed) => {
            keepForever(failed);
            this._classify(e);
            this._release(live);
        });
    }

    /**
     * Disposes an effect's core objects (a full or a partial build). After an
     * abort they are kept reachable instead. Cold.
     */
    disposeEffect(fx: GpuEffect): void {
        if (fx.disposed) return;
        if (this.aborted || !this._bracket || this._bracket.isOpen) {
            keepForever(fx.handles());
            return;
        }
        this._bracket.open(Gpu33Phase.Offscreen);
        try {
            try {
                fx.dispose();
            } catch (e) {
                if (this._gl) endActiveOps(this._gl);
                console.error(`${LABEL}: disposing an effect failed: ${e instanceof Error ? e.message : e}`);
                this._classify(e);
            }
            // Either way: handles parked earlier (a failed camera eviction) or by
            // this dispose are kept; any left live are released.
            const { live, failed } = fx.takeHandles();
            keepForever(failed);
            this._release(live);
        } finally {
            this._bracket.close();
        }
    }

    // A fatal error disables the module (aborted). Cold.
    private _classify(error: unknown): void {
        if (this._isFatal(error)) {
            this.aborted = true;
            this._disable('the core failed: ' + (error as Error).message, true);
        }
    }

    // A WebAssembly trap, or anything thrown once the core reported an abort.
    private _isFatal(error: unknown): boolean {
        return this.aborted || Gpu33CocosContext.isFatal(error);
    }

    // The core's onAbort, from inside the failing call (both core builds): the
    // module is dead before the error reaches any catch. Cold.
    private _onCoreAbort(what: unknown): void {
        this.aborted = true;
        this._disable('the core aborted: ' + String(what), true);
    }

    // Deletes handles one by one; once the core aborted — or for a handle whose
    // delete failed — they are kept reachable instead (see the header). Cold; a
    // bracket is open when they own GL objects.
    private _release(handles: CoreObject[]): void {
        for (let i = 0; i < handles.length; i++) {
            if (this.aborted) {
                keepForever(handles.slice(i));
                return;
            }
            try {
                handles[i].delete();
            } catch (e) {
                keepForever([handles[i]]);
                this._classify(e);
            }
        }
    }

    /**
     * Starts simulating `effect` and drawing it where the engine draws `model`, its
     * phantom: in the render scene (3D), or as a UI batch the owner commits and
     * records in `ui` (2D).
     */
    // Registering again (another model) replaces the registration.
    add(effect: GpuEffect, model: Model, ui: UiSubmission | null): void {
        if (this.disabled) throw new Error(this.disabled);
        const ia = model.subModels[0].inputAssembler;
        const i = this._effects.indexOf(effect);
        if (i === -1) {
            this._effects.push(effect);
            this._models.push(model);
            this._ias.push(ia);
            this._uis.push(ui);
        } else {
            this._phantoms.delete(this._ias[i]);
            this._models[i] = model;
            this._ias[i] = ia;
            this._uis[i] = ui;
        }
        this._phantoms.set(ia, { effect, ui });
        this._driver!.add(effect);
        this._pendingCameras = true;
    }

    remove(effect: GpuEffect): void {
        const i = this._effects.indexOf(effect);
        if (i !== -1) {
            this._phantoms.delete(this._ias[i]);
            this._effects.splice(i, 1);
            this._models.splice(i, 1);
            this._ias.splice(i, 1);
            this._uis.splice(i, 1);
        }
        this._driver?.remove(effect);
    }

    /**
     * Destroys a phantom made by createPhantomModel. `drawPending`: a UI batch of
     * this frame holds it, so it goes after the frame's draw — also on a disabled
     * host. Cold.
     */
    destroyPhantom(phantom: Phantom, drawPending: boolean): void {
        this._retirement.retire(phantom, drawPending);
    }

    /**
     * A phantom model on `node`: one transparent pass (no depth for `ui`), a
     * zero-vertex point IA (§4.2). Not added anywhere; destroyed by destroyPhantom.
     */
    createPhantomModel(node: Node, effectAsset: EffectAsset, halfExtent: number, ui: boolean): Phantom {
        const root = director.root!;
        const vb = root.device.createBuffer(new gfx.BufferInfo(
            gfx.BufferUsageBit.VERTEX | gfx.BufferUsageBit.TRANSFER_DST, gfx.MemoryUsageBit.DEVICE, 12, 12));
        vb.update(new Float32Array(3));
        const attrs = [new gfx.Attribute(gfx.AttributeName.ATTR_POSITION, gfx.Format.RGB32F)];
        const subMesh = new RenderingSubMesh([vb], attrs, gfx.PrimitiveMode.POINT_LIST);
        const material = new Material();
        let model: renderer.scene.Model | null = null;
        try {
            material.initialize({ effectAsset, technique: ui ? PHANTOM_TECHNIQUE_2D : PHANTOM_TECHNIQUE_3D });
            model = root.createModel(PhantomModel);
            model.node = model.transform = node;
            // As a MeshRenderer: only the live node.layer decides the visibility.
            model.visFlags = Layers.Enum.NONE;
            model.initSubModel(0, subMesh, material);
            model.createBoundingShape(new Vec3(-halfExtent, -halfExtent, -halfExtent), new Vec3(halfExtent, halfExtent, halfExtent));
            model.subModels[0].inputAssembler.vertexCount = 0;
            return { model, subMesh, material };
        } catch (e) {
            if (model) root.destroyModel(model);
            subMesh.destroy();
            material.destroy();
            throw e;
        }
    }

    private async _load(): Promise<void> {
        const mirror = this._mirror!;
        const gl = mirror.gl;
        const t0 = performance.now();
        const factory = (NPGPU as any).default ?? NPGPU;
        // The asm.js core aborts with an ordinary Error, not WebAssembly.RuntimeError:
        // onAbort is what tells an abort apart in both builds.
        const npgpu = await factory({ onAbort: (what: unknown) => this._onCoreAbort(what) });
        if (this.disabled) throw new Error(this.disabled);
        this.npgpu = npgpu;
        this.capabilities = enableCapabilities(gl);

        const changer = new Gpu33StateChanger(mirror);
        changer.bindModule(npgpu);
        npgpu.npStateChanger = changer;
        npgpu.GL.makeContextCurrent(npgpu.GL.registerContext(gl, {}));
        this._bracket = new Gpu33Bracket(mirror, changer, npgpu.GL);
        this.core = this.offscreen(() => npgpu.Context.createWithDirectStateChanger(true));
        if (!this.core) throw new Error('Context: ' + npgpu.errorMessage());
        this._scratch = this.offscreen(() => new ScratchTarget(gl));
        this._driver = new FrameDriver(gl, this._bracket, this.core,
            (e) => this._isFatal(e) || !!this.disabled,
            (e) => this._disable('the core failed: ' + (e instanceof Error ? e.message : String(e)),
                this._isFatal(e)));
        diag.coreLoadMs = performance.now() - t0;
    }

    private _flush(): void {
        if (!this.disabled) this._driver?.flush();
    }

    // EVENT_BEFORE_RENDER: root.cameraList is this frame's list. Creates camera
    // instances only for the cameras that can see an effect's phantom, deletes those
    // of cameras destroyed or no longer seeing it; a camera seeing it but frustum-
    // culled keeps its instance (and sort history). Hot check.
    // Under director.pause() no lateUpdate runs, but frames render: the render
    // placement is refreshed here.
    private _prepareCameras(): void {
        this._renderFrame++;
        if (this.disabled || !this.core) return;
        const effects = this._effects;
        if (director.isPaused()) {
            for (let i = 0; i < effects.length; i++) {
                const sync = effects[i].syncPlacement;
                if (sync) sync();
            }
        }
        const cameras = director.root!.cameraList;
        const frame = director.getTotalFrames();
        let work = this._pendingCameras;
        for (let i = 0; i < effects.length && !work; i++) {
            const fx = effects[i];
            if (fx.latched) continue;
            this._staleIndex = i;
            if (fx.hasCameraWhere(this._cameraStale)) work = true;
            for (let c = 0; c < cameras.length && !work; c++) {
                const cam = cameras[c];
                if (this._seesNow(i, cam, frame) && !fx.cameraInst(cam)) work = true;
            }
        }
        this._staleIndex = -1;
        this._watchUiVisibility(cameras, frame);
        if (work) this._syncCameras(cameras, frame);
    }

    // Hot: see watchUiVisibility.
    private _watchUiVisibility(cameras: ReadonlyArray<Camera>, frame: number): void {
        const effects = this._effects;
        for (let i = 0; i < effects.length; i++) {
            const ui = this._uis[i];
            if (ui && !effects[i].latched && watchUiVisibility(ui, cameras, frame)) this._warnUnseenUi(i);
        }
    }

    // Cold.
    private _warnUnseenUi(i: number): void {
        this._uis[i]!.warned = true;
        console.warn(`NeutrinoGpu: no camera sees the layer of node '${this._models[i].node.name}', so its 2D effect `
            + 'is not drawn. Give the node a layer the Canvas camera sees, usually UI_2D.');
    }

    // Whether `cam` can see effect i's phantom: the render scene's visibility test
    // (3D), or the UI phase's over the effect's last submission (2D). Hot.
    private _sees(i: number, cam: Camera): boolean {
        const ui = this._uis[i];
        return ui ? cameraSeesUiBatch(cam.scene, cam.visibility, ui.scene, ui.layer) : cameraSees(cam, this._models[i]);
    }

    // As _sees, and a 2D effect must have been submitted this frame. Hot.
    private _seesNow(i: number, cam: Camera, frame: number): boolean {
        const ui = this._uis[i];
        return (!ui || ui.frame === frame) && this._sees(i, cam);
    }

    // Cold.
    private _syncCameras(cameras: ReadonlyArray<Camera>, frame: number): void {
        const effects = this._effects;
        this._pendingCameras = false;
        this._bracket!.open(Gpu33Phase.Offscreen);
        try {
            for (let i = 0; i < effects.length; i++) {
                const fx = effects[i];
                if (fx.latched) continue;
                try {
                    this._staleIndex = i;
                    diag.camerasEvicted += fx.evictCameras(this._cameraStale);
                    for (const cam of cameras) {
                        if (this._seesNow(i, cam, frame) && !fx.cameraInst(cam)) { fx.addCamera(cam); diag.camerasCreated++; }
                    }
                } catch (e) {
                    this._coreFailure(fx, e);
                    if (this.disabled) return;
                }
            }
        } finally {
            this._staleIndex = -1;
            this._bracket!.close();
        }
    }

    // Right after the engine's own zero-vertex draw of the phantom: its PSO,
    // descriptors, framebuffer and viewport are applied. A sorted effect gets its
    // sort pass first, only from here: a camera that does not draw it, sorts nothing.
    private _draw(fx: GpuEffect, ui: boolean): void {
        if (this.disabled || fx.latched || !this.core) return;
        const cam = this._scope;
        if (!cam) { diag.noScope++; return; }
        let slot = fx.cameraSlot(cam);
        if (slot === -1) slot = this._addLazyCamera(fx, cam);
        if (slot === -1) return;
        if (fx.preRenderDue(slot, this._renderFrame) && !this._preRender(fx, slot, cam)) return;
        const camInst = fx.slotInst(slot);
        const core = this.core;
        const bracket = this._bracket!;
        bracket.open(ui ? Gpu33Phase.Draw2D : Gpu33Phase.Draw3D);
        try {
            this._uploadCamera(cam);
            if (!fx.textures.bindUnits(this._gl!, this._samplers!)) throw new Error(fx.textures.bindError);
            core.beginRender();
            fx.render(camInst);
            core.endRender();
            diag.draws++;
        } catch (e) {
            diag.drawFailures++;
            this._coreFailure(fx, e);
        } finally {
            bracket.close();
        }
    }

    // The sort pass of (fx, camera) for this render frame, in its own Offscreen
    // bracket before the Draw one (the mirror does not nest). The camera goes up
    // with its own viewport, then the pass renders into the scratch target. A
    // failure is handled inside the bracket; the draw is skipped. Hot.
    private _preRender(fx: GpuEffect, slot: number, cam: Camera): boolean {
        const bracket = this._bracket!;
        bracket.open(Gpu33Phase.Offscreen);
        try {
            this._uploadCamera(cam);
            this._scratch!.use();
            fx.preRender(slot, this._renderFrame);
            this.core!.endPreRender();
            diag.preRenders++;
            return true;
        } catch (e) {
            diag.drawFailures++;
            this._coreFailure(fx, e);
            return false;
        } finally {
            bracket.close();
        }
    }

    // A view only the adapter knows (not in cameraList). Cold, before the
    // brackets of the draw: the mirror does not nest. Returns its slot, -1 on a failure.
    private _addLazyCamera(fx: GpuEffect, cam: Camera): number {
        try {
            this.offscreen(() => fx.addCamera(cam, true));
            diag.camerasLazy++;
            return fx.cameraSlot(cam);
        } catch (e) {
            if (!this.disabled) fx.fail(e);
            return -1;
        }
    }

    // The failure protocol, inside the failed call's bracket.
    private _coreFailure(fx: GpuEffect | null, error: unknown): void {
        if (this._gl) endActiveOps(this._gl);
        if (this._isFatal(error)) this._disable('the core failed: ' + (error as Error).message, true);
        else if (fx) fx.fail(error);
    }

    // The camera of this draw, the viewport in physical pixels as the engine set it.
    // The core skips the upload when nothing changed. Hot.
    private _uploadCamera(cam: Camera): void {
        const q = cam.node.worldRotation;
        Vec3.transformQuat(_up, Vec3.UNIT_Y, q);
        Vec3.transformQuat(_right, Vec3.UNIT_X, q);
        const p = cam.position, f = cam.forward, m = cam.matViewProj;
        const mirror = this._mirror!;
        this.core!.beginPreRenderFast(p.x, p.y, p.z, f.x, f.y, f.z, _up.x, _up.y, _up.z, _right.x, _right.y, _right.z,
            m.m00, m.m01, m.m02, m.m03, m.m04, m.m05, m.m06, m.m07,
            m.m08, m.m09, m.m10, m.m11, m.m12, m.m13, m.m14, m.m15,
            mirror.viewportWidth, mirror.viewportHeight);
    }

    // Patches DeviceRenderScene.prototype.record, found structurally (its holder
    // fields are private and mangled). Terminal: a failure is reported once.
    private _bootstrapCustom(): void {
        this._customBootstrapped = true;
        try {
            const adapter = findSceneRecordAdapter((director.root as any).customPipeline);
            const host = this;
            this._patches.patch(adapter.prototype, 'record', (origRecord) => function (this: any): void {
                const prev = host._scope;
                host._scope = this.camera;
                try {
                    origRecord.call(this);
                } finally {
                    host._scope = prev;
                }
            });
            diag.scopeSource = 'custom-record';
            diag.discover = `ok (nodes ${adapter.search.nodes}, edges ${adapter.search.edges})`;
        } catch (e) {
            diag.discover = 'failed: ' + (e as Error).message;
            console.error(`${LABEL}: the custom render pipeline is not supported by this engine version; effects are not drawn. ${diag.discover}`);
        }
    }

    private _afterDraw(): void {
        if (diag.checkGlErrors && this._gl && this._gl.getError() !== 0) diag.glErrors++;
    }

    private _deleteCore(): void {
        const bracket = this._bracket!;
        bracket.open(Gpu33Phase.Offscreen);
        try {
            this.core!.delete();
        } catch (e) {
            keepForever([this.core]);
        } finally {
            bracket.close();
        }
    }

    // director.reset() force-releases every asset, the phantom effect among them.
    private _onReset(): void {
        this._effectGen++;
        this._effectAsset = null;
        this._effectLoad = null;
    }

    // Off for good (see the header). `fatal`: the core aborted. Deleting the
    // samplers is safe inside an open bracket: the mirror clears their bindings
    // and restores the engine's on close.
    private _disable(reason: string, fatal = false): void {
        if (this.disabled) return;
        this.disabled = reason;
        diag.fatal = reason;
        console.error(`${LABEL}: disabled: ${reason}.`);
        if (fatal) this.aborted = true;
        for (const fx of this._effects) this.disposeEffect(fx);
        if (this.core) {
            if (this.aborted || this._bracket!.isOpen) keepForever([this.core]);
            else this._deleteCore();
            this.core = null;
        }
        if (!this._installed) return;
        this._patches.restoreAll();
        director.off(Director.EVENT_AFTER_UPDATE, this._flush, this);
        director.off(Director.EVENT_BEFORE_RENDER, this._prepareCameras, this);
        director.off(Director.EVENT_AFTER_DRAW, this._afterDraw, this);
        director.off(Director.EVENT_RESET, this._onReset, this);
        if (this._pipeline) {
            this._pipeline.off('render-camera-begin', this._onCameraBegin);
            this._pipeline.off('render-camera-end', this._onCameraEnd);
            this._pipeline = null;
        }
        this._gl!.canvas.removeEventListener('webglcontextlost', this._onContextLost);
        this._samplers!.dispose();
        this._scratch?.dispose();
        this._scratch = null;
        this._phantoms.clear();
        this._effects.length = 0;
        this._models.length = 0;
        this._ias.length = 0;
        this._uis.length = 0;
        this._scope = null;
        if ((globalThis as any).__gpu33Host === this) (globalThis as any).__gpu33Host = null;
    }
}

(globalThis as any).__gpu33Diag = diag;
