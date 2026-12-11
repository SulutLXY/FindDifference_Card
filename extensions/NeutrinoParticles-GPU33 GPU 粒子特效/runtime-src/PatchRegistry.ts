// Owns every monkey patch the host puts on engine objects (#429 TDD §4.5).
//
// - The original is never read through `obj.method`: in the editor, GFX objects are
//   Proxies whose `get` returns a fresh function taking the raw target from the
//   call's receiver, which breaks when called with the raw target as `this`.
//   Own property descriptors and the prototype chain bypass that trap.
// - Patches are marked. After a script reload in the editor the engine objects
//   survive while this module is new: a marked patch found on the target is the
//   previous instance's own patch, so it is replaced (its original is reused),
//   never wrapped.
// - A foreign patch (someone else's own function) is chained, never discarded.

const PATCH_MARK = Symbol.for('neutrinoparticles.gpu33.patch');

type AnyFn = (...args: any[]) => any;

interface PatchRecord {
    target: object;
    name: string;
    original: AnyFn;
    patched: AnyFn;
    // The own property the patch replaced, restored on teardown (null: none).
    ownBefore: PropertyDescriptor | null;
}

export class PatchRegistry {
    private readonly _records: PatchRecord[] = [];

    /**
     * Replaces `target[name]` with `make(original)` and returns the original, which
     * the patch must call with the raw `this` it receives.
     */
    patch<F extends AnyFn>(target: object, name: string, make: (original: F) => F): F {
        const own = Object.getOwnPropertyDescriptor(target, name) ?? null;
        let original: AnyFn | null = null;
        let ownBefore = own;
        if (own && typeof own.value === 'function') {
            const previous = (own.value as any)[PATCH_MARK] as { original: AnyFn; ownBefore: PropertyDescriptor | null } | undefined;
            if (previous) {
                original = previous.original;
                ownBefore = previous.ownBefore;
            } else {
                original = own.value;
            }
        } else if (!own) {
            original = findOnPrototypes(target, name);
        }
        if (!original) throw new Error(`NeutrinoParticles GPU: cannot patch ${name}: no method found`);

        const patched = make(original as F);
        Object.defineProperty(patched, PATCH_MARK, { value: { original, ownBefore } });
        (target as any)[name] = patched;
        this._records.push({ target, name, original, patched, ownBefore });
        return original as F;
    }

    /** Number of patches installed through this registry. */
    get size(): number {
        return this._records.length;
    }

    /**
     * Removes the patches in reverse order. A patch someone else has wrapped since
     * cannot be removed without breaking their chain; it is left in place and counted.
     */
    restoreAll(): number {
        let left = 0;
        for (let i = this._records.length - 1; i >= 0; i--) {
            const r = this._records[i];
            const cur = Object.getOwnPropertyDescriptor(r.target, r.name);
            if (!cur || cur.value !== r.patched) { left++; continue; }
            if (r.ownBefore) Object.defineProperty(r.target, r.name, r.ownBefore);
            else delete (r.target as any)[r.name];
        }
        this._records.length = 0;
        return left;
    }
}

function findOnPrototypes(obj: object, name: string): AnyFn | null {
    for (let p = Object.getPrototypeOf(obj); p; p = Object.getPrototypeOf(p)) {
        const d = Object.getOwnPropertyDescriptor(p, name);
        if (d) return typeof d.value === 'function' ? d.value : null;
    }
    return null;
}
