// The effect parameters a component was asked for (#429 IBCT TDD §6.1): emitter
// properties, generators paused, particle counting. They outlive the core effect:
// the component builds it asynchronously and rebuilds it (a new EffectInst, with
// export defaults) on disable/enable, a pipelineMode change or an atlas change, so
// every build replays them before its first initialize().
//
// Records keep the order of the last writes across both scopes (all emitters /
// one emitter): the core applies them in that order and the later write wins. A
// record is keyed by (emitter, name, arity): a write of another arity is a separate
// record the core ignores (as it ignores unknown names), so it never erases a
// valid one. Values are copied; rewriting an existing key does not allocate.
// cc-free.

import type { CoreObject } from './GpuEffect';

/** A property value: a number (1 component) or 2..4 components (a quaternion: 4). */
export type ParamValue = number | ArrayLike<number>;

export interface ParamRecord {
    /** null: every emitter that owns the property; otherwise that emitter ('' is a name too). */
    readonly emitter: string | null;
    readonly name: string;
    readonly arity: number;
    /** The value, `arity` components; handed to the core as is. */
    readonly value: number[];
}

/** 1..4 for a valid value, 0 otherwise. */
export function arityOf(value: ParamValue): number {
    if (typeof value === 'number') return 1;
    const n = value ? value.length : 0;
    return n >= 2 && n <= 4 ? n : 0;
}

export class EffectParams {
    generatorsPaused = false;
    trackNumParticles = false;
    private readonly _records: ParamRecord[] = [];

    get records(): readonly ParamRecord[] {
        return this._records;
    }

    /** Stores a write; null for an invalid value (ignored, as the core ignores it). */
    set(emitter: string | null, name: string, value: ParamValue): ParamRecord | null {
        const arity = arityOf(value);
        if (arity === 0) return null;
        const records = this._records;
        let at = -1;
        for (let i = 0; i < records.length; i++) {
            const r = records[i];
            if (r.arity === arity && r.name === name && r.emitter === emitter) { at = i; break; }
        }
        let rec: ParamRecord;
        if (at === -1) {
            rec = { emitter, name, arity, value: new Array<number>(arity) };
            records.push(rec);
        } else {
            // The latest write goes last.
            rec = records[at];
            for (let i = at; i < records.length - 1; i++) records[i] = records[i + 1];
            records[records.length - 1] = rec;
        }
        if (arity === 1) rec.value[0] = value as number;
        else for (let i = 0; i < arity; i++) rec.value[i] = (value as ArrayLike<number>)[i];
        return rec;
    }

    /** The stored all-emitter value of (name, arity): a number, a copy of the components, or undefined. */
    get(name: string, arity: number): number | number[] | undefined {
        const records = this._records;
        for (let i = records.length - 1; i >= 0; i--) {
            const r = records[i];
            if (r.arity === arity && r.name === name && r.emitter === null)
                return arity === 1 ? r.value[0] : r.value.slice();
        }
        return undefined;
    }

    /** Replays every write and the generators state into a new EffectInst, before its initialize(). */
    replay(inst: CoreObject): void {
        for (const r of this._records) EffectParams.apply(inst, r);
        if (this.generatorsPaused) inst.pauseGenerators();
    }

    /** Hands one write to the core (CPU only: applied at its next update or initialize). */
    static apply(inst: CoreObject, r: ParamRecord): void {
        const v = r.value;
        if (r.emitter === null) {
            switch (r.arity) {
                case 1: inst.setProp1(r.name, v[0]); break;
                case 2: inst.setProp2(r.name, v); break;
                case 3: inst.setProp3(r.name, v); break;
                default: inst.setPropQ(r.name, v); break;
            }
        } else {
            switch (r.arity) {
                case 1: inst.setPropInEmitter1(r.emitter, r.name, v[0]); break;
                case 2: inst.setPropInEmitter2(r.emitter, r.name, v); break;
                case 3: inst.setPropInEmitter3(r.emitter, r.name, v); break;
                default: inst.setPropInEmitterQ(r.emitter, r.name, v); break;
            }
        }
    }
}
