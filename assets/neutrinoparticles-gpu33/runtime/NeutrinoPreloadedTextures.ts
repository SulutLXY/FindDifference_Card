// Copy of js/v1.1/runtime/cocos/extension/runtime-src/NeutrinoPreloadedTextures.ts (#429 R17): keep in sync.
// Frames held by preloadEffectTextures() — TDD_393 §5.7 v3 (R10), CC3.
//
// A COPY of cocos2 NeutrinoPreloadedTextures: everything up to the
// package-wide instance below must stay identical to it (the jest gate
// preloader-parity.test.js compares them). Only the ownership differs: CC3
// frames are given back through NeutrinoFrameOwnership, which destroys the
// wrappers the loader synthesized once their last owner lets go.
//
// The registry is what turns "the textures are in the engine cache" into "the
// effect builds inside onLoad": NeutrinoTextureLoader looks a texture up here
// BEFORE asking the asset manager, and a hit is delivered synchronously, with
// no engine callback in between.

import { discardFrame, releaseFrame } from './NeutrinoFrameOwnership';

/** How the registry takes and gives back a published frame. */
export interface FrameOwnership {
    /** The frame becomes published: take the registry's reference. */
    retain(frame: unknown): void;
    /** The last holder left: give the registry's reference back. */
    release(frame: unknown): void;
    /** A loaded frame lost the race to an already-published one. */
    discard(frame: unknown): void;
}

/** A registry hit: a frame, or a remembered failure (frame === null). */
export interface PreloadedTexture {
    frame: unknown | null;
    /** Why the texture is missing; empty for a frame. */
    diagnostic: string;
}

interface Entry extends PreloadedTexture {
    /** Handles holding this uuid — one per handle, however many effects use it. */
    holders: number;
}

export class NeutrinoPreloadedTextures {
    private _entries = new Map<string, Entry>();
    private _generation = 0;
    private _ownership: FrameOwnership;

    constructor(ownership: FrameOwnership) {
        this._ownership = ownership;
    }

    /**
     * Bumped by invalidate(). A handle remembers the generation it was made
     * in; once this moves on, the handle's holds are gone and releasing it
     * must not touch the entries of the new generation.
     */
    get generation(): number {
        return this._generation;
    }

    /** Test-visible. */
    get size(): number {
        return this._entries.size;
    }

    lookup(uuid: string): PreloadedTexture | null {
        return this._entries.get(uuid) || null;
    }

    /**
     * Add one holder for `uuid` with what its load produced, and return the
     * frame now published for it (null for a failure).
     *
     * ATOMIC against a second preload of the same texture: an entry that is
     * already published keeps its frame and the newcomer's own frame is
     * discarded, so every component sees ONE frame per uuid. A remembered
     * failure is replaced by a later success — a retry is allowed to win.
     */
    acquire(uuid: string, frame: unknown | null, diagnostic: string): unknown | null {
        const entry = this._entries.get(uuid);
        if (!entry) {
            if (frame) this._ownership.retain(frame);
            this._entries.set(uuid, { frame, diagnostic: frame ? '' : diagnostic, holders: 1 });
            return frame;
        }

        ++entry.holders;
        if (!entry.frame && frame) {
            this._ownership.retain(frame);
            entry.frame = frame;
            entry.diagnostic = '';
        } else if (frame && frame !== entry.frame) {
            this._ownership.discard(frame);
        }
        return entry.frame;
    }

    /** Drop one holder; the last one gives the frame back. */
    releaseHold(uuid: string): void {
        const entry = this._entries.get(uuid);
        if (!entry) return;
        if (--entry.holders > 0) return;
        this._entries.delete(uuid);
        if (entry.frame) this._ownership.release(entry.frame);
    }

    /**
     * The context lifecycle ended (a game restart): every handle is over. The
     * frames are given back through the same release as a last holder, and
     * the generation moves on so stale handles become no-ops. Best effort: a
     * release that throws (the engine may have destroyed the assets by then)
     * does not stop the others; the first error is rethrown once every frame
     * has been given back.
     */
    invalidate(): void {
        const entries = Array.from(this._entries.values());
        this._entries.clear();
        ++this._generation;
        let hadError = false;
        let firstError: unknown;
        for (let i = 0; i < entries.length; ++i) {
            if (!entries[i].frame) continue;
            try {
                this._ownership.release(entries[i].frame);
            } catch (e) {
                if (!hadError) { hadError = true; firstError = e; }
            }
        }
        if (hadError) throw firstError;
    }
}

/**
 * The package-wide registry. Its reference is an ordinary addRef; giving it
 * back goes through NeutrinoFrameOwnership: an engine frame with decRef(false)
 * (kept cached, R4), a synthesized wrapper destroyed by its last owner. A
 * loaded frame that lost the race was never retained: a wrapper nobody holds
 * is destroyed, an engine frame is left to the asset manager.
 */
export const preloadedTextures = new NeutrinoPreloadedTextures({
    retain: (frame: any) => { frame.addRef(); },
    release: (frame: any) => { releaseFrame(frame); },
    discard: (frame: any) => { discardFrame(frame); },
});
