// The core objects of one effect (#429 §4.4, §4.9): its EffectSource,
// EffectModel, EffectInst and one CameraEffectInst per camera.
//
// Two-phase: the constructor makes no core call; create() does, and on failure
// leaves what it made for the owner to dispose() — only while the core is still
// usable. After a WASM abort the owner keeps the effect alive instead
// (handles()): embind finalizes a collected smart-pointer handle by calling its
// native destructor, which would run in the dead module, outside any bracket.
// Every method that calls the core runs inside a bracket the caller opened:
// create/addCamera/restart in Offscreen, update in the driver's Offscreen
// bracket, preRender in Offscreen, render in Draw. Disposal order is the dependency order: camera
// instances (they point into the EffectInst), the instance, the model, the
// source. Camera lookups are hot: no allocations.
//
// It is the FrameDriver's unit (DrivenEffect): the owner stores the frame's dt
// in `pendingDt` and keeps `placement` current (`syncPlacement` lets the host
// refresh it on frames without an update); a failure latches it.

import { EffectTextures } from './EffectTextures';
import { EffectParams, ParamRecord } from './EffectParams';
import type { DrivenEffect } from './FrameDriver';
import { Placement } from './Placement';

/** The embind core module (gpu33.renderer.js.cpp), the part used here. */
export interface CoreModule {
    EffectSource: { create(text: string): CoreObject | null };
    EffectModel: {
        createWithTextureAlpha(context: CoreObject, source: CoreObject, remapping: number[][],
            numTextures: number, reindexing: number[], straightAlpha: boolean[]): CoreObject | null;
    };
    EffectInst: { create(model: CoreObject): CoreObject };
    CameraEffectInst: { create(effect: CoreObject): CoreObject };
    NANVEC3: unknown;
    errorMessage(): string;
}

export interface CoreObject {
    delete(): void;
    [method: string]: any;
}

function deleteOrPark(h: CoreObject, failed: CoreObject[]): void {
    try {
        h.delete();
    } catch (e) {
        failed.push(h);
        throw e;
    }
}

/** EffectInst::NO_EXTERNAL_SEED: the default seed. */
const NO_EXTERNAL_SEED = 0xFFFFFFFF;

interface CameraEntry {
    camera: object;
    inst: CoreObject;
    // Created by an actual draw, not ahead of it.
    lazy: boolean;
    // Render frame of its last completed preRender; NO_FRAME: due.
    preRendered: number;
}

const NO_FRAME = -1;

/** Decides a camera instance is no longer needed. Hot: must not allocate. */
export type CameraStale = (camera: object, lazy: boolean) => boolean;

export class GpuEffect implements DrivenEffect {
    readonly textures: EffectTextures;
    /** Simulation pose and render model, kept current by the owner. */
    readonly placement: Placement;
    pendingDt = 0;
    /** Set by the owner: refreshes `placement` from its node. */
    syncPlacement: (() => void) | null = null;
    /** Why the effect stopped, empty while it runs. */
    error = '';
    /** The camera instances sort (EffectModel.needsPreRender): known after create(). */
    needsPreRender = false;

    private readonly _npgpu: CoreModule;
    private _source: CoreObject | null = null;
    private _model: CoreObject | null = null;
    private _inst: CoreObject | null = null;
    private readonly _cameras: CameraEntry[] = [];
    // Handles whose delete() threw.
    private readonly _failed: CoreObject[] = [];
    // initialize() arguments, reused (cold path).
    private readonly _pos = [0, 0, 0];
    private readonly _rot = [1, 0, 0, 0];

    constructor(npgpu: CoreModule, textures: EffectTextures, placement: Placement,
        private readonly _label = 'NeutrinoGpu') {
        this._npgpu = npgpu;
        this.textures = textures;
        this.placement = placement;
    }

    /**
     * Cold, Offscreen bracket. Throws with the core's message when it refuses the
     * effect, and before any camera instance when the GPU cannot run its sort pass
     * (`floatBlend`: float render targets with blending). `params` are replayed
     * before the first initialize(), so a presimulation already runs with them.
     */
    create(coreContext: CoreObject, shaderText: string, floatBlend: boolean, params: EffectParams | null = null): void {
        const npgpu = this._npgpu;
        const textures = this.textures;
        this._source = npgpu.EffectSource.create(shaderText);
        if (!this._source) throw new Error('EffectSource: ' + npgpu.errorMessage());
        this._model = npgpu.EffectModel.createWithTextureAlpha(coreContext, this._source,
            textures.remapping, textures.sources.length, textures.reindexing, textures.straightAlpha);
        if (!this._model) throw new Error('EffectModel: ' + npgpu.errorMessage());
        if (this._model.needsFloatBlend() && !floatBlend)
            throw new Error('depth sorting needs float render targets with blending (EXT_color_buffer_float, EXT_float_blend)');
        this.needsPreRender = this._model.needsPreRender();
        this._inst = npgpu.EffectInst.create(this._model);
        if (params) {
            params.replay(this._inst);
            if (params.trackNumParticles) this._inst.setActivityReadback(true);
        }
        this._initialize(this.placement);
    }

    // Control calls (cold, the caller runs them under the failure protocol). Only
    // setActivityReadback needs a bracket (Offscreen): it makes or frees GL objects.

    setParam(r: ParamRecord): void {
        EffectParams.apply(this._inst!, r);
    }

    getParam(name: string, arity: number): number | number[] {
        const inst = this._inst!;
        switch (arity) {
            case 1: return inst.getProp1(name);
            case 2: return inst.getProp2(name);
            case 3: return inst.getProp3(name);
            default: return inst.getPropQ(name);
        }
    }

    /**
     * The export's emitter properties as plain data; the embind vectors are freed.
     * On a throw they are parked with the failed handles instead (never deleted:
     * the module may be dead), and the caller's failure protocol takes over.
     */
    enumerateProperties(): Array<{ emitterName: string; name: string; arity: number; default: number[] }> {
        const out: Array<{ emitterName: string; name: string; arity: number; default: number[] }> = [];
        const list: CoreObject = this._inst!.enumerateEmitterProperties();
        let def: CoreObject | null = null;
        try {
            for (let i = 0; i < list.size(); i++) {
                const info = list.get(i);
                def = info.default as CoreObject;
                const values: number[] = [];
                for (let j = 0; j < def.size(); j++) values.push(def.get(j));
                def.delete();
                def = null;
                out.push({ emitterName: String(info.emitterName), name: String(info.name), arity: info.arity, default: values });
            }
            list.delete();
        } catch (e) {
            // `def` / `list` are still ours here, their delete() included.
            if (def) this._failed.push(def);
            this._failed.push(list);
            throw e;
        }
        return out;
    }

    setGeneratorsPaused(paused: boolean): void {
        if (paused) this._inst!.pauseGenerators();
        else this._inst!.unpauseGenerators();
    }

    /** Offscreen bracket. */
    setActivityReadback(enabled: boolean): void {
        this._inst!.setActivityReadback(enabled);
    }

    /** A new motion baseline at the current placement; live particles stay where they are. */
    resetPosition(): void {
        const p = this.placement;
        this._pos[0] = p.px; this._pos[1] = p.py; this._pos[2] = p.pz;
        this._rot[0] = p.qw; this._rot[1] = p.qx; this._rot[2] = p.qy; this._rot[3] = p.qz;
        this._inst!.resetPosition(this._pos, this._rot);
    }

    isEmpty(): boolean {
        return this._inst!.isEmpty();
    }

    /** Tracked: the exact count of the latest readback (-1 until known); otherwise non-empty emitters. */
    numParticles(tracked: boolean): number {
        return tracked ? this._inst!.activityReadbackNumParticles() : this._inst!.numActiveParticles();
    }

    activityReadbackFailed(): boolean {
        return this._inst!.activityReadbackFailed();
    }

    /**
     * Texture names of the export, in its texture order. No GL. On a failure the
     * handles go to `onFailure`, which owns them from then on: `live` ones were
     * never deleted, a `failed` one threw from its delete() and must not be
     * deleted again (embind changes its state before the destructor runs). Rethrows.
     */
    static textureNames(npgpu: CoreModule, shaderText: string,
        onFailure: (error: unknown, live: CoreObject[], failed: CoreObject[]) => void): string[] {
        let source: CoreObject | null = null;
        let list: CoreObject | null = null;
        const failed: CoreObject[] = [];
        try {
            source = npgpu.EffectSource.create(shaderText);
            if (!source) throw new Error('EffectSource: ' + npgpu.errorMessage());
            // The embind property returns a copy of the vector: freed here.
            list = source.textures as CoreObject;
            const names: string[] = [];
            for (let i = 0; i < list.size(); i++) names.push(list.get(i) as string);
            const l = list;
            list = null;
            deleteOrPark(l, failed);
            const src = source;
            source = null;
            deleteOrPark(src, failed);
            return names;
        } catch (e) {
            const live: CoreObject[] = [];
            if (list) live.push(list);
            if (source) live.push(source);
            onFailure(e, live, failed);
            throw e;
        }
    }

    get latched(): boolean {
        return this.error !== '';
    }

    /** Latches the effect; logged once. */
    fail(error: unknown): void {
        if (this.error) return;
        this.error = (error instanceof Error ? error.message : String(error)) || 'failed';
        console.error(`${this._label}: the effect stopped: ${this.error}`);
    }

    /** No core object left. */
    get disposed(): boolean {
        return this._inst === null && this._model === null && this._source === null
            && this._cameras.length === 0 && this._failed.length === 0;
    }

    /**
     * Hands every core handle over to the caller; the effect is disposed after it.
     * `failed` ones threw from delete() and must not be deleted again.
     */
    takeHandles(): { live: CoreObject[]; failed: CoreObject[] } {
        const failed = this._failed.slice();
        this._failed.length = 0;
        const live = this.handles();
        this._cameras.length = 0;
        this._inst = this._model = this._source = null;
        return { live, failed };
    }

    /** Every core handle (failed ones too): what an abandoned effect must keep reachable. */
    handles(): CoreObject[] {
        const out: CoreObject[] = this._failed.slice();
        for (const c of this._cameras) out.push(c.inst);
        if (this._inst) out.push(this._inst);
        if (this._model) out.push(this._model);
        if (this._source) out.push(this._source);
        return out;
    }

    get cameraCount(): number {
        return this._cameras.length;
    }

    /** The camera instance of `camera`, or null. Hot. */
    cameraInst(camera: object): CoreObject | null {
        const slot = this.cameraSlot(camera);
        return slot === -1 ? null : this._cameras[slot].inst;
    }

    /** Index of `camera`'s instance, -1 if none; valid until cameras are added or evicted. Hot. */
    cameraSlot(camera: object): number {
        const cameras = this._cameras;
        for (let i = 0; i < cameras.length; i++) {
            if (cameras[i].camera === camera) return i;
        }
        return -1;
    }

    /** Hot. */
    slotInst(slot: number): CoreObject {
        return this._cameras[slot].inst;
    }

    /** The slot's instance still needs its sort pass in render frame `frame`. Hot. */
    preRenderDue(slot: number, frame: number): boolean {
        return this.needsPreRender && this._cameras[slot].preRendered !== frame;
    }

    /**
     * Offscreen bracket, the camera uploaded: the slot's sort pass, then marks it
     * done for `frame` (not on a throw: it stays due). Hot.
     */
    preRender(slot: number, frame: number): void {
        const entry = this._cameras[slot];
        const m = this.placement.model;
        entry.inst.preRenderFast(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7],
            m[8], m[9], m[10], m[11], m[12], m[13], m[14], m[15]);
        entry.preRendered = frame;
    }

    /** Cold, Offscreen bracket. `lazy`: created by an actual draw. */
    addCamera(camera: object, lazy = false): CoreObject {
        const existing = this.cameraInst(camera);
        if (existing) return existing;
        const inst = this._npgpu.CameraEffectInst.create(this._inst!);
        this._cameras.push({ camera, inst, lazy, preRendered: NO_FRAME });
        return inst;
    }

    /** Deletes the camera instances `isStale` accepts (out of the list first, as in dispose()). Returns how many. */
    evictCameras(isStale: CameraStale): number {
        const cameras = this._cameras;
        let evicted = 0;
        for (let i = cameras.length - 1; i >= 0; i--) {
            if (!isStale(cameras[i].camera, cameras[i].lazy)) continue;
            const inst = cameras[i].inst;
            const last = cameras.pop()!;
            if (i < cameras.length) cameras[i] = last;
            evicted++;
            deleteOrPark(inst, this._failed);
        }
        return evicted;
    }

    /** True when some camera instance is one `isStale` accepts. Hot. */
    hasCameraWhere(isStale: CameraStale): boolean {
        const cameras = this._cameras;
        for (let i = 0; i < cameras.length; i++) {
            if (isStale(cameras[i].camera, cameras[i].lazy)) return true;
        }
        return false;
    }

    /** Driver's Offscreen bracket. Hot. */
    update(dt: number): void {
        const p = this.placement;
        this._inst!.updateFast(dt, p.px, p.py, p.pz, p.qw, p.qx, p.qy, p.qz);
    }

    /** Cold, Offscreen bracket: a new run from the current placement; camera sort pipelines go cold. */
    restart(): void {
        this.pendingDt = 0;
        this._initialize(this.placement);
        for (const c of this._cameras) {
            c.preRendered = NO_FRAME;
            c.inst.reset();
        }
    }

    /** Draw bracket, camera uploaded, textures bound. Hot. */
    render(cameraInst: CoreObject): void {
        const m = this.placement.model;
        cameraInst.setModelMatrixFast(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7],
            m[8], m[9], m[10], m[11], m[12], m[13], m[14], m[15]);
        cameraInst.render();
    }

    /** Idempotent; needs a bracket like any core call that frees GL objects. */    // Each handle leaves its field before its delete(); one whose delete() throws
    // is parked in `_failed`. A failed dispose leaves the live handles in place
    // and the failed one apart.
    dispose(): void {
        const cameras = this._cameras;
        while (cameras.length > 0) deleteOrPark(cameras.pop()!.inst, this._failed);
        if (this._inst) { const h = this._inst; this._inst = null; deleteOrPark(h, this._failed); }
        if (this._model) { const h = this._model; this._model = null; deleteOrPark(h, this._failed); }
        if (this._source) { const h = this._source; this._source = null; deleteOrPark(h, this._failed); }
    }

    private _initialize(p: Placement): void {
        this._pos[0] = p.px; this._pos[1] = p.py; this._pos[2] = p.pz;
        this._rot[0] = p.qw; this._rot[1] = p.qx; this._rot[2] = p.qy; this._rot[3] = p.qz;
        this._inst!.initialize(this._pos, this._rot, this._npgpu.NANVEC3, NO_EXTERNAL_SEED);
    }
}
