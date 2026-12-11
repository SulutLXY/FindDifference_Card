// Runs the simulation of every effect once per frame (#429 R15, §4.4 p.1).
//
// Components store the engine's dt in lateUpdate(); the director's
// AFTER_UPDATE calls flush(): ONE Offscreen bracket around beginUpdate ->
// update of each effect with its pending dt -> endUpdate. Pending dt is consumed
// once; a paused component does not add any, so there is no catch-up.
//
// A failing effect (R12): its leftover GL operations are ended, it is latched
// (its fail() is called) and the bracket is restored and reopened, so the next
// effects run on a clean state. A failure the context reports as fatal (WASM
// abort, lost context) stops the driver: the whole module is disabled.

import { endActiveOps } from './ActiveOps';
import { Gpu33Phase } from './Gpu33StateChanger';

export interface DrivenEffect {
    /** Seconds to simulate at the next flush. */
    pendingDt: number;
    /** A latched effect is skipped. */
    readonly latched: boolean;
    update(dt: number): void;
    fail(error: unknown): void;
}

export interface BracketLike {
    open(phase: Gpu33Phase): void;
    close(): void;
}

export interface UpdateContextLike {
    beginUpdate(): void;
    endUpdate(): void;
}

export class FrameDriver {
    /** Set by a fatal failure; nothing runs after it. */
    fatalError: unknown = null;

    private readonly _effects: DrivenEffect[] = [];

    constructor(
        private readonly _gl: WebGL2RenderingContext,
        private readonly _bracket: BracketLike,
        private readonly _core: UpdateContextLike,
        private readonly _isFatal: (error: unknown) => boolean,
        private readonly _onFatal: (error: unknown) => void) {}

    get count(): number {
        return this._effects.length;
    }

    add(effect: DrivenEffect): void {
        if (this._effects.indexOf(effect) === -1) this._effects.push(effect);
    }

    remove(effect: DrivenEffect): void {
        const i = this._effects.indexOf(effect);
        if (i === -1) return;
        const last = this._effects.pop()!;
        if (i < this._effects.length) this._effects[i] = last;
    }

    /** Hot: no allocations on the normal path. */
    flush(): void {
        if (this.fatalError !== null || !this._hasWork()) return;
        const effects = this._effects;
        this._bracket.open(Gpu33Phase.Offscreen);
        try {
            this._core.beginUpdate();
            for (let i = 0; i < effects.length; i++) {
                const effect = effects[i];
                if (effect.latched || effect.pendingDt <= 0) continue;
                const dt = effect.pendingDt;
                effect.pendingDt = 0;
                try {
                    effect.update(dt);
                } catch (error) {
                    if (!this._recover(effect, error)) return;
                }
            }
            this._core.endUpdate();
        } catch (error) {
            this._fatal(error);
        } finally {
            this._bracket.close();
        }
    }

    private _hasWork(): boolean {
        const effects = this._effects;
        for (let i = 0; i < effects.length; i++) {
            if (!effects[i].latched && effects[i].pendingDt > 0) return true;
        }
        return false;
    }

    // False when the failure is fatal (the bracket is closed by flush()).
    private _recover(effect: DrivenEffect, error: unknown): boolean {
        endActiveOps(this._gl);
        if (this._isFatal(error)) {
            this._fatal(error);
            return false;
        }
        effect.fail(error);
        this._bracket.close();
        this._bracket.open(Gpu33Phase.Offscreen);
        this._core.beginUpdate();
        return true;
    }

    private _fatal(error: unknown): void {
        if (this.fatalError !== null) return;
        this.fatalError = error;
        this._onFatal(error);
    }
}
