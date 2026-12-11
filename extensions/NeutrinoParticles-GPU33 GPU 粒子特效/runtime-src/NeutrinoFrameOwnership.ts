// Copy of js/v1.1/runtime/cocos/extension/runtime-src/NeutrinoFrameOwnership.ts (#429 R17): keep in sync.
// Who owns an effect's sprite frames, and how each kind is given back —
// TDD_393 §5.7 v3 (R10), CC3 counterpart of cocos2 NeutrinoFrameOwnership.
//
// Nothing is given back with auto-release (#393 R4, extended to CC3 by Р13):
// a texture stays cached after its last effect, so the next instance gets it
// at once instead of downloading and uploading it again. Freeing the cache is
// the game's call (assetManager.releaseUnusedAssets, bundle.releaseAll).
//
// A frame is one of two kinds:
//  - an ENGINE asset (a SpriteFrame from the asset manager or an atlas): given
//    back with decRef(false);
//  - a SYNTHESIZED wrapper the loader built around an engine Texture2D or
//    ImageAsset. Its uuid is empty, and the release manager queues assets BY
//    uuid, so decRef() does not reliably free it (and SpriteFrame.destroy()
//    does not free its texture). It is destroyed explicitly instead, when the
//    last owner — a component or the preload registry — lets go, i.e. when
//    its refCount reaches zero.
// A wrapper holds a reference to the engine asset it wraps for its whole life:
// neither SpriteFrame.texture nor Texture2D.image takes one, so without it
// releaseUnusedAssets() could free the asset under a live effect. It is given
// back with decRef(false) too.
//
// Engine-free (constructors are injected) so that jest can see it.

/** The slice of cc.Asset this module uses. */
export interface RefCountedAsset {
    readonly refCount: number;
    addRef(): unknown;
    decRef(autoRelease?: boolean): unknown;
    destroy(): unknown;
}

/** The constructors a wrapper is built with. */
export interface FrameEngineLike {
    SpriteFrame: new () => any;
    Texture2D: new () => any;
}

interface Synthesized {
    /** The engine asset the wrapper holds a reference to. */
    backing: RefCountedAsset;
    /** A Texture2D made by us around an ImageAsset, destroyed with the frame. */
    texture: RefCountedAsset | null;
}

const _synthesized: WeakMap<object, Synthesized> = new WeakMap();

/** A SpriteFrame over an engine Texture2D. */
export function wrapTexture(engine: FrameEngineLike, texture: RefCountedAsset): any {
    const frame = new engine.SpriteFrame();
    frame.texture = texture;
    texture.addRef();
    _synthesized.set(frame, { backing: texture, texture: null });
    return frame;
}

/** A SpriteFrame over a new Texture2D over an engine ImageAsset. */
export function wrapImage(engine: FrameEngineLike, image: RefCountedAsset): any {
    const texture = new engine.Texture2D();
    texture.image = image;
    const frame = new engine.SpriteFrame();
    frame.texture = texture;
    image.addRef();
    _synthesized.set(frame, { backing: image, texture });
    return frame;
}

/** True for a wrapper this module built and has not destroyed yet. */
export function isSynthesized(frame: unknown): boolean {
    return !!frame && _synthesized.has(frame as object);
}

/** An owner lets go of a frame it took with addRef(). */
export function releaseFrame(frame: RefCountedAsset): void {
    if (!_synthesized.has(frame)) {
        frame.decRef(false);
        return;
    }
    frame.decRef(false);
    if (frame.refCount === 0) _destroy(frame);
}

/**
 * A frame nobody took: a wrapper is destroyed, unless an owner holds it after
 * all. Idempotent (a destroyed wrapper is forgotten); engine assets are left
 * to the asset manager.
 */
export function discardFrame(frame: unknown): void {
    if (!frame || !_synthesized.has(frame as object)) return;
    if ((frame as RefCountedAsset).refCount === 0) _destroy(frame as RefCountedAsset);
}

function _destroy(frame: RefCountedAsset): void {
    const s = _synthesized.get(frame)!;
    _synthesized.delete(frame);
    frame.destroy();
    if (s.texture) s.texture.destroy();
    s.backing.decRef(false);
}

/**
 * The frames one component holds. A build COMMITS its frames: they are
 * retained before it runs, and kept only if it succeeds; a failed or thrown
 * build gives them back, which destroys the wrappers nobody else holds.
 */
export class NeutrinoFrameOwnership {
    private _owned: RefCountedAsset[] = [];

    /** Frames currently retained (test-visible; do not mutate). */
    get owned(): RefCountedAsset[] {
        return this._owned;
    }

    /**
     * Run `build` with `frames` retained, swapping ownership only if it
     * succeeds. The previous set is released on success and kept otherwise.
     *
     * @returns whatever `build` returned, or false if it threw.
     */
    commitIfBuilt(frames: (RefCountedAsset | null)[],
                  build: () => boolean,
                  onError?: (e: unknown) => void): boolean {
        const previous = this._owned;
        this._owned = [];
        for (let i = 0; i < frames.length; ++i) {
            const frame = frames[i];
            if (frame) {
                frame.addRef();
                this._owned.push(frame);
            }
        }

        let built = false;
        try {
            built = build();
        } catch (e) {
            if (onError) onError(e);
        }

        if (built) {
            this._release(previous);
            return true;
        }
        this._release(this._owned);
        this._owned = previous;
        return false;
    }

    /** Release everything owned. Safe to call repeatedly. */
    releaseAll(): void {
        this._release(this._owned);
    }

    private _release(frames: RefCountedAsset[]): void {
        for (let i = 0; i < frames.length; ++i) releaseFrame(frames[i]);
        // Emptied so a second release cannot give the same frame back twice.
        frames.length = 0;
    }
}
