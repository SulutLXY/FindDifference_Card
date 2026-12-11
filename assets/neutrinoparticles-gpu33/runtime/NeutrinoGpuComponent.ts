// A GPU33 effect on a node (#429 TDD §4): the base of the generated
// NeutrinoGpuEffect_<name> components, which supply the exported shader text and
// register their textures database.
//
// Two render paths (§4.11), chosen by pipelineMode: 3D — the phantom model is in
// the render scene and draws in the transparent queue; 2D (under a RenderRoot2D)
// — the UI batcher walks this component (a UIRenderer) and it commits the
// phantom in sibling order, masks included. A UIRenderer either way, as JS 1.1.
//
// Build (cold, generation-checked — a late step after disable/reset is dropped):
// core ready -> texture frames loaded (the JS 1.1 loader) -> EffectTextures +
// GpuEffect in an Offscreen bracket, frames committed only if the build succeeds
// -> phantom model (in the render scene for 3D) -> registered with the host. A
// frame changing its UVs or texture (dynamic atlas) rebuilds it, as does a change
// of the resolved path. Teardown hands the phantom to the host (destroyed after
// the frame's draw if the batcher already holds it), disposes the core objects
// unless the host is disabled (then they are abandoned), and releases the frames.
// Per frame: lateUpdate(dt) stores dt and the placement (§4.7); the host
// simulates on AFTER_UPDATE and draws when the engine draws the phantom.
import {
    _decorator, Node, SpriteAtlas, SpriteFrame, Texture2D, ImageAsset, assetManager, director,
    isValid, Mat4, js, EffectAsset, UIRenderer, RenderRoot2D, Enum,
} from 'cc';
import { BUILD } from 'cc/env';
import { Gpu33CocosContext, Phantom } from './Gpu33CocosContext';
import { GpuEffect } from './GpuEffect';
import { EffectParams, ParamValue } from './EffectParams';
import { EffectTextures } from './EffectTextures';
import { Placement } from './Placement';
import { NeutrinoTextureLoader } from './NeutrinoTextureLoader';
import { NeutrinoFrameOwnership } from './NeutrinoFrameOwnership';
import { resolveBundleName } from './NeutrinoTexturesDatabase';
import { NeutrinoGpuPipelineMode, UiSubmission, findUiRoot, resolveUi } from './UiRoute';

export { NeutrinoGpuPipelineMode };
Enum(NeutrinoGpuPipelineMode);
// Inspector labels: 'UI_2D' read as the Cocos layer of that name.
const PipelineModeLabels = Enum({
    Auto: NeutrinoGpuPipelineMode.AUTO,
    'Screen 2D': NeutrinoGpuPipelineMode.SCREEN_2D,
    'World 3D': NeutrinoGpuPipelineMode.WORLD_3D,
});

const { ccclass, property, executeInEditMode } = _decorator;

const rootOf = (n: Node): RenderRoot2D | null => n.getComponent(RenderRoot2D);

@ccclass('NeutrinoGpuComponent')
@executeInEditMode
export class NeutrinoGpuComponent extends UIRenderer {
    /** The exported .shader text; set by the generated subclass. */
    static shaderSource = '';
    /** The bundle the generated subclass's textures database is registered under. */
    static defaultBundleName = 'resources';

    @property({ type: NeutrinoGpuPipelineMode })
    private _pipelineMode = NeutrinoGpuPipelineMode.AUTO;

    @property({
        type: PipelineModeLabels,
        tooltip: 'Render path:\n- Auto: 2D under a Canvas (RenderRoot2D), 3D otherwise\n'
            + '- Screen 2D: the UI batcher (sibling order, masks)\n- World 3D: the 3D scene (transparent queue, depth test)',
    })
    get pipelineMode(): NeutrinoGpuPipelineMode {
        return this._pipelineMode;
    }
    set pipelineMode(value: NeutrinoGpuPipelineMode) {
        if (value === this._pipelineMode) return;
        this._pipelineMode = value;
        this._rebuild();
    }

    @property({ type: Node, tooltip: 'Particles simulate in the space of this node (world space if empty)' })
    worldParent: Node | null = null;

    @property({ tooltip: 'Freezes the simulation' })
    paused = false;

    @property({ type: SpriteAtlas, tooltip: 'Takes the effect textures from this atlas first' })
    spriteAtlas: SpriteAtlas | null = null;

    @property({ tooltip: 'Bundle with the effect textures; empty: the effect\'s own' })
    bundleName = '';

    @property({ tooltip: 'Prefix of every texture name' })
    texturesPrefixPath = '';

    @property({ tooltip: 'Half extent of the bounding box for culling and sorting (3D)' })
    boundsHalfExtent = 500;

    private _effect: GpuEffect | null = null;
    private _phantom: Phantom | null = null;
    // The host the effect was built with: once it is disabled, nothing is drawn.
    private _host: Gpu33CocosContext | null = null;
    // The path the current phantom was built for, and the UI root it submits under.
    private _ui = false;
    private _uiRoot: RenderRoot2D | null = null;
    private readonly _submission = new UiSubmission();
    private _warnedNoUiRoot = false;
    private _loader: NeutrinoTextureLoader | null = null;
    private readonly _frames = new NeutrinoFrameOwnership();
    private readonly _placement = new Placement();
    private readonly _world = new Float64Array(16);
    private readonly _parent = new Float64Array(16);
    private _build = 0;
    // The build in flight (its generation), 0 when none: built, failed or torn down.
    private _pendingBuild = 0;
    // What the game asked for; replayed into every build (TDD §6.1).
    private readonly _params = new EffectParams();
    private _trackFailureReported = false;
    // Bound once: the host calls it on frames without lateUpdate (director.pause()).
    private readonly _syncPlacement = (): void => this._computePlacement();

    get effect(): GpuEffect | null {
        return this._effect;
    }

    /** Starts the effect anew from the node's current placement; parameters are kept. */
    restart(): void {
        const fx = this._usable();
        if (!fx) return;
        this._computePlacement();
        const host = Gpu33CocosContext.instance();
        try {
            host.offscreen(() => fx.restart());
        } catch (e) {
            if (!host.disabled) fx.fail(e);
        }
    }

    // Effect parameters (TDD §6.1). They are kept by the component: set before the
    // effect is built (in onLoad/start) or before a rebuild, they apply to every
    // build from its first frame. Not for per-frame use: each call passes strings
    // to the core.

    /**
     * Sets a property in every emitter that owns it. `value`: a number, or 2..4
     * components (a quaternion as [w, x, y, z]). A name no emitter owns, or a value
     * of another size, is ignored. Seen from the next simulated frame.
     */
    setPropertyInAllEmitters(name: string, value: ParamValue): void {
        const r = this._params.set(null, name, value);
        if (r) this._control((fx) => fx.setParam(r), undefined);
    }

    /**
     * Sets a property only in the emitter `emitterName` (the sanitized name from
     * enumerateEmitterProperties(); effects exported with DESC v3+).
     */
    setPropertyInEmitter(emitterName: string, name: string, value: ParamValue): void {
        const r = this._params.set(emitterName, name, value);
        if (r) this._control((fx) => fx.setParam(r), undefined);
    }

    /**
     * The property's value in the first emitter that owns it (`arity`: 1..4). Built:
     * the core's value, which takes a set one from the next simulated frame. Not
     * built: the value last set for all emitters, or undefined.
     */
    getPropertyFromAllEmitters(name: string, arity: 1): number | undefined;
    getPropertyFromAllEmitters(name: string, arity: 2): [number, number] | undefined;
    getPropertyFromAllEmitters(name: string, arity: 3): [number, number, number] | undefined;
    getPropertyFromAllEmitters(name: string, arity: 4): [number, number, number, number] | undefined;
    getPropertyFromAllEmitters(name: string, arity: 1 | 2 | 3 | 4): number | number[] | undefined;
    getPropertyFromAllEmitters(name: string, arity: 1 | 2 | 3 | 4): number | number[] | undefined {
        if (this._usable()) return this._control((fx) => fx.getParam(name, arity), undefined);
        return this._params.get(name, arity);
    }

    /** Every emitter property of the export with its default; [] until the effect is built. */
    enumerateEmitterProperties(): Array<{ emitterName: string; name: string; arity: number; default: number[] }> {
        return this._control((fx) => fx.enumerateProperties(), []);
    }

    /** Stops the generators: no new particles, live ones play out. */
    pauseGenerators(): void {
        this._params.generatorsPaused = true;
        this._control((fx) => fx.setGeneratorsPaused(true), undefined);
    }

    unpauseGenerators(): void {
        this._params.generatorsPaused = false;
        this._control((fx) => fx.setGeneratorsPaused(false), undefined);
    }

    /**
     * Takes the node's current placement as a new start for the motion (a
     * teleport): no trail from the old position. Live particles stay where they are.
     */
    resetPosition(): void {
        if (!this._usable()) return;
        this._computePlacement();
        this._control((fx) => fx.resetPosition(), undefined);
    }

    /**
     * Exact particle counting on or off (off by default): the GPU writes the count
     * after every simulated frame, getNumParticles() reads it a few frames late.
     */
    trackNumParticles(enabled: boolean): void {
        if (enabled && !this._params.trackNumParticles) this._trackFailureReported = false;
        this._params.trackNumParticles = enabled;
        const fx = this._usable();
        if (!fx) return;
        const host = Gpu33CocosContext.instance();
        try {
            host.offscreen(() => fx.setActivityReadback(enabled));
        } catch (e) {
            if (!host.disabled) fx.fail(e);
        }
    }

    /**
     * Tracked: the exact live particle count of the latest readback, -1 until known.
     * Untracked: the number of non-empty emitters (WebGL2 reports no more). Not built: -1 tracked, 0 untracked.
     */
    getNumParticles(): number {
        const tracked = this._params.trackNumParticles;
        if (!this._usable()) return tracked ? -1 : 0;
        return this._control((fx) => {
            if (tracked && fx.activityReadbackFailed() && !this._trackFailureReported) {
                this._trackFailureReported = true;
                console.warn(`${this._label}: this WebGL implementation cannot read the particle count back; getNumParticles() stays -1.`);
            }
            return fx.numParticles(tracked);
        }, tracked ? -1 : 0);
    }

    /**
     * False is definite: every emitter reported no live particle since the (re)start.
     * True while the effect is being built. False when it cannot run (stopped effect, disabled host).
     */
    hasActiveParticles(): boolean {
        if (Gpu33CocosContext.instance().disabled) return false;
        if (!this._effect) return this._pendingBuild !== 0;
        return this._control((fx) => !fx.isEmpty(), false);
    }

    onEnable(): void {
        super.onEnable();
        this.node.on(Node.EventType.PARENT_CHANGED, this._onParentChanged, this);
        const host = Gpu33CocosContext.instance();
        if (!host.install()) return;
        const gen = ++this._build;
        this._pendingBuild = gen;
        Promise.all([host.ready(), host.phantomEffect()]).then(
            ([, phantom]) => {
                if (!this._alive(gen)) return;
                try {
                    this._loadTextures(gen, phantom);
                } catch (e) {
                    // A synchronous throw (an atlas or the asset manager): the build stops here.
                    this._loader?.cancel();
                    this._loader = null;
                    this._buildEnded(gen);
                    console.error(`${this._label}: the effect is not built: ${e instanceof Error ? e.message : e}`);
                }
            },
            (e) => {
                if (!this._alive(gen)) return;
                this._buildEnded(gen);
                console.error(`${this._label}: ${e instanceof Error ? e.message : e}`);
            });
    }

    onDisable(): void {
        super.onDisable();
        this.node.off(Node.EventType.PARENT_CHANGED, this._onParentChanged, this);
        this._build++;
        this._teardown();
    }

    // The render model follows the node even when paused: only simulation time stops.
    lateUpdate(dt: number): void {
        const fx = this._effect;
        if (!fx || fx.latched) return;
        this._computePlacement();
        if (!this.paused) fx.pendingDt += dt;
    }

    // No assembler: the phantom carries no geometry.
    protected _flushAssembler(): void {
        // Intentionally empty.
    }

    protected _canRender(): boolean {
        const host = this._host, fx = this._effect;
        return this._ui && this._phantom !== null && fx !== null && !fx.latched && host !== null && !host.disabled;
    }

    // The UI batcher, in sibling order. The batcher caches the render flag, so the
    // state is checked here too. Hot: no allocations.
    protected _render(batcher: any): void {
        const phantom = this._phantom, fx = this._effect, root = this._uiRoot, host = this._host;
        if (!this._ui || !phantom || !root || !fx || fx.latched || !host || host.disabled) return;
        batcher.commitModel(this, phantom.model, phantom.material);
        const s = this._submission;
        s.scene = root._getRenderScene();
        s.layer = this.node.layer;
        s.frame = director.getTotalFrames();
    }

    private get _label(): string {
        return js.getClassName(this) || 'NeutrinoGpuComponent';
    }

    private get _statics(): typeof NeutrinoGpuComponent {
        return this.constructor as typeof NeutrinoGpuComponent;
    }

    // Checked after every async step: this build is still current and the host still works.
    private _alive(gen: number): boolean {
        return gen === this._build && isValid(this, true) && this.enabledInHierarchy
            && !Gpu33CocosContext.instance().disabled;
    }

    // Own re-parenting: a different path rebuilds; the same path under another UI
    // root only follows it. Ancestors moving are not seen (as JS 1.1).
    private _onParentChanged(): void {
        if (!this._phantom) return;
        const root = findUiRoot(this.node, rootOf);
        if (resolveUi(this._pipelineMode, root) !== this._ui) {
            this._rebuild();
            return;
        }
        this._uiRoot = root;
        this._warnNoUiRoot();
    }

    private _warnNoUiRoot(): void {
        if (!this._ui || this._uiRoot || this._warnedNoUiRoot) return;
        this._warnedNoUiRoot = true;
        console.warn(`${this._label}: Screen 2D needs a Canvas (RenderRoot2D) above the node; the effect is not drawn.`);
    }

    private _loadTextures(gen: number, phantom: EffectAsset): void {
        const host = Gpu33CocosContext.instance();
        const source = this._statics.shaderSource;
        if (!source) {
            this._buildEnded(gen);
            console.error(`${this._label}: no shader source; use a generated NeutrinoGpuEffect_* component.`);
            return;
        }
        let names: string[];
        try {
            names = host.textureNames(source);
        } catch (e) {
            this._buildEnded(gen);
            console.error(`${this._label}: the effect is not built: ${e instanceof Error ? e.message : e}`);
            return;
        }
        const bundle = resolveBundleName(this.bundleName, this._statics.defaultBundleName);
        if (bundle.warning) console.warn(`${this._label}: ${bundle.warning}`);
        this._loader?.cancel();
        const loader = new NeutrinoTextureLoader({
            assetManager: assetManager as any,
            engine: { SpriteFrame, Texture2D, ImageAsset },
            label: this._label,
            textureNames: names,
            bundleName: bundle.bundleName,
            texturesPrefixPath: this.texturesPrefixPath,
            spriteAtlas: this.spriteAtlas,
            // Editor and preview alike: only a build loads from the bundle by path.
            isEditor: !BUILD,
            isAlive: () => this._alive(gen),
            logError: (m) => console.error(m),
            logWarn: (m) => console.warn(m),
            onLoaded: (frames) => this._onTextures(gen, frames, phantom),
        });
        this._loader = loader;
        loader.start();
    }

    private _onTextures(gen: number, frames: (SpriteFrame | null)[], phantomEffect: EffectAsset): void {
        this._loader = null;
        if (!this._alive(gen)) return;
        this._buildEnded(gen);
        const host = Gpu33CocosContext.instance();
        // Built only after the previous build was torn down (and its frames released),
        // so a failed build leaves nothing: commitIfBuilt gives these frames back.
        this._frames.commitIfBuilt(frames as any[], () => {
            const renderScene = this.node.scene && this.node.scene.renderScene;
            if (!renderScene) throw new Error('the node is not in a scene');
            const uiRoot = findUiRoot(this.node, rootOf);
            const ui = resolveUi(this._pipelineMode, uiRoot);
            const textures = new EffectTextures(frames as any[]);
            this._computePlacement();
            const fx = new GpuEffect(host.npgpu!, textures, this._placement, this._label);
            fx.syncPlacement = this._syncPlacement;
            let phantom: Phantom;
            try {
                host.offscreen(() => fx.create(host.core!, this._statics.shaderSource, host.capabilities!.sorting, this._params));
                phantom = host.createPhantomModel(this.node, phantomEffect, this.boundsHalfExtent, ui);
            } catch (e) {
                this._disposeEffect(fx);
                throw e;
            }
            if (!ui) renderScene.addModel(phantom.model);
            this._effect = fx;
            this._phantom = phantom;
            this._host = host;
            this._ui = ui;
            this._uiRoot = uiRoot;
            this._submission.reset();
            host.add(fx, phantom.model, ui ? this._submission : null);
            textures.watch(SpriteFrame.EVENT_UV_UPDATED, () => this._rebuild());
            if (ui) this.markForUpdateRenderData();
            this._warnNoUiRoot();
            return true;
        }, (e) => console.error(`${this._label}: the effect is not built: ${e instanceof Error ? e.message : e}`));
    }

    private _rebuild(): void {
        if (!this.enabledInHierarchy) return;
        this.onDisable();
        this.onEnable();
    }

    private _buildEnded(gen: number): void {
        if (this._pendingBuild === gen) this._pendingBuild = 0;
    }

    // The built effect when it can take core calls, else null.
    private _usable(): GpuEffect | null {
        const fx = this._effect;
        return fx && !fx.latched && !Gpu33CocosContext.instance().disabled ? fx : null;
    }

    // A control call on the built effect under the failure protocol; `fallback`
    // when there is none or the call failed (the effect is latched then).
    private _control<T>(call: (fx: GpuEffect) => T, fallback: T): T {
        const fx = this._usable();
        if (!fx) return fallback;
        const host = Gpu33CocosContext.instance();
        try {
            return host.control(() => call(fx));
        } catch (e) {
            if (!host.disabled) fx.fail(e);
            return fallback;
        }
    }

    private _teardown(): void {
        this._pendingBuild = 0;
        this._loader?.cancel();
        this._loader = null;
        const host = Gpu33CocosContext.instance();
        const fx = this._effect;
        if (fx) {
            host.remove(fx);
            fx.textures.unwatch();
            this._disposeEffect(fx);
            this._effect = null;
        }
        const phantom = this._phantom;
        if (phantom) {
            // A batch committed this frame still holds its IA and descriptor set.
            host.destroyPhantom(phantom, this._ui && this._submission.frame === director.getTotalFrames());
            this._phantom = null;
        }
        this._host = null;
        this._ui = false;
        this._uiRoot = null;
        this._submission.reset();
        // After the effect that drew with them is gone.
        this._frames.releaseAll();
    }

    private _disposeEffect(fx: GpuEffect): void {
        fx.syncPlacement = null;
        Gpu33CocosContext.instance().disposeEffect(fx);
    }

    // Hot: no allocations.
    private _computePlacement(): void {
        Mat4.toArray(this._world as any, this.node.worldMatrix);
        const parent = this.worldParent && isValid(this.worldParent, true) ? this.worldParent : null;
        if (parent) Mat4.toArray(this._parent as any, parent.worldMatrix);
        // A singular worldParent keeps the last placement.
        this._placement.compute(this._world, parent ? this._parent : null);
    }
}
