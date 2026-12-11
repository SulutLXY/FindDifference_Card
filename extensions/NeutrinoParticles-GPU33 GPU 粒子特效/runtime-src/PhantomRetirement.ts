// Destroys phantoms a UI batch of the current frame may still hold (#429 TDD
// §4.11): their input assembler and descriptor set must live until the frame's
// draw is over. Independent of the host's life: a host disabled mid-frame (a
// core abort while rendering) still lets the frame finish with them. cc-free.

export class PhantomRetirement<P> {
    private readonly _pending: P[] = [];
    private _scheduled = false;
    private readonly _flush = (): void => {
        this._scheduled = false;
        const pending = this._pending;
        for (let i = 0; i < pending.length; i++) this._destroy(pending[i]);
        pending.length = 0;
    };

    /**
     * `destroy` destroys one phantom; `afterDraw(cb)` calls cb once after the
     * current frame's draw (director.once(EVENT_AFTER_DRAW)).
     */
    constructor(private readonly _destroy: (p: P) => void,
        private readonly _afterDraw: (cb: () => void) => void) {}

    /** `drawPending`: a batch of this frame holds it — destroyed after the draw. Cold. */
    retire(phantom: P, drawPending: boolean): void {
        if (!drawPending) {
            this._destroy(phantom);
            return;
        }
        this._pending.push(phantom);
        if (!this._scheduled) {
            this._scheduled = true;
            this._afterDraw(this._flush);
        }
    }

    get pendingCount(): number {
        return this._pending.length;
    }
}
