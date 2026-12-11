// Copy of js/v1.1/runtime/cocos/extension/runtime-src/NeutrinoTextureLoader.ts (#429 R17): keep in sync.
// Loads the textures of one CC3 effect — TDD_393 §5.7 v3 (R10).
//
// Split out of NeutrinoComponent (which extends a runtime `cc` class jest
// cannot instantiate) so that the async load is testable, as CC2's
// NeutrinoTextureLoader is. The engine pieces are injected; this file imports
// no `cc`.
//
// Order per texture, as the component always did: the sprite atlas, then the
// textures database; outside a build the asset is loaded by uuid, in a build
// from the bundle as `<path>/spriteFrame`, then `<path>/texture`, then the
// ImageAsset at `<path>`.
//
// The frames handed to onLoaded are BORROWED: whoever keeps one takes its own
// reference (NeutrinoFrameOwnership). A wrapper this load synthesized and that
// nobody took by the time onLoaded returns — or that a cancelled load leaves
// behind — is destroyed here.

import { findTexture, getTexturesPrefix, stripExtension, TextureDesc } from './NeutrinoTexturesDatabase';
import { discardFrame, FrameEngineLike, wrapImage, wrapTexture } from './NeutrinoFrameOwnership';
import { PreloadedTexture } from './NeutrinoPreloadedTextures';

export type LoadCallback = (err: unknown, asset: any) => void;

export interface TextureBundleLike {
    load(path: string, type: unknown, cb: LoadCallback): void;
}

export interface TextureAssetManagerLike {
    loadAny(uuid: string, cb: LoadCallback): void;
    /** A bundle that is already loaded, or null. */
    getBundle(name: string): TextureBundleLike | null;
    loadBundle(name: string, cb: (err: unknown, bundle: TextureBundleLike) => void): void;
}

/** The slice of a cc.SpriteAtlas this module uses. */
export interface SpriteAtlasLike {
    getSpriteFrame(name: string): unknown;
}

export interface TextureEngineLike extends FrameEngineLike {
    ImageAsset: new (...args: any[]) => any;
}

/**
 * Everything one effect's texture load needs, readable WITHOUT onLoad
 * (NeutrinoComponent.getTextureLoadSpec). The component's own load and
 * preloadEffectTextures() both start from it (#393 R10). Same shape as CC2's.
 */
export interface TextureLoadSpec {
    /** The constructed effect model (its `textures` named the list below). */
    model: any;
    textureNames: string[];
    /** The RESOLVED bundle. */
    bundleName: string;
    /** Non-empty when an Inspector bundle override fell back to the default. */
    bundleWarning: string;
    texturesPrefixPath: string;
    spriteAtlas: SpriteAtlasLike | null;
    generateNoise: boolean;
    generateCurlNoise: boolean;
}

/** What became of one requested texture (onLoaded's second argument). */
export interface TextureLoadDetail {
    /** The database uuid; null when the database had no entry or an atlas served it. */
    uuid: string | null;
    /** Why the entry is null; empty on success. */
    failure: string;
}

export interface TextureLoaderDeps {
    assetManager: TextureAssetManagerLike;
    engine: TextureEngineLike;
    /** Prefix of every message (the component's class name); 'NeutrinoParticles' if absent. */
    label?: string;
    /** File names straight from effectModel.textures[], e.g. ['1.png']. */
    textureNames: string[];
    /** The RESOLVED bundle: its database names the textures, its prefix leads the bundle path. */
    bundleName: string;
    /** Per-component prefix prepended to every texture name. */
    texturesPrefixPath: string;
    spriteAtlas: SpriteAtlasLike | null;
    /** Outside a build (editor, preview): assets are loaded by uuid. */
    isEditor: boolean;
    /** True while the owner is alive. */
    isAlive: () => boolean;
    logError: (message: string) => void;
    logWarn: (message: string) => void;
    /**
     * Frames preloadEffectTextures() already holds (#393 R10), consulted by
     * uuid before the asset manager. A hit is delivered SYNCHRONOUSLY, so the
     * effect builds inside onLoad. A remembered failure (frame null) settles
     * the texture as failed without logging again; the preload reported it.
     */
    preloaded?: { lookup(uuid: string): PreloadedTexture | null };
    /**
     * Called once, with one entry per requested name; a failed entry is null.
     * Never called after cancel(), nor once the owner died.
     */
    onLoaded: (frames: (any | null)[], details: TextureLoadDetail[]) => void;
}

export class NeutrinoTextureLoader {
    private _deps: TextureLoaderDeps;
    private _frames: (any | null)[];
    private _details: TextureLoadDetail[];
    private _settled: boolean[];
    private _remaining: number;
    private _finished = false;
    private _cancelled = false;
    private _bundle: TextureBundleLike | null = null;
    private _bundleRequested = false;
    private _bundleWaiters: Array<(bundle: TextureBundleLike | null, err: unknown) => void> = [];

    constructor(deps: TextureLoaderDeps) {
        this._deps = deps;
        this._frames = new Array(deps.textureNames.length).fill(null);
        this._details = deps.textureNames.map(() => ({ uuid: null, failure: '' }));
        this._settled = new Array(deps.textureNames.length).fill(false);
        this._remaining = deps.textureNames.length;
    }

    /** Abandon the load: pending callbacks become no-ops, onLoaded never fires. */
    cancel(): void {
        if (this._finished) return;
        this._cancelled = true;
        this._finished = true;
        this._discardAll();
    }

    /** True once the load settled or was abandoned (test-visible). */
    get finished(): boolean {
        return this._finished;
    }

    private get _label(): string {
        return this._deps.label || 'NeutrinoParticles';
    }

    start(): void {
        const { textureNames, spriteAtlas } = this._deps;
        const label = this._label;
        if (textureNames.length === 0) {
            this._finish();
            return;
        }

        for (let index = 0; index < textureNames.length && !this._finished; ++index) {
            const path = stripExtension(this._deps.texturesPrefixPath + textureNames[index]);

            if (spriteAtlas) {
                const frame = spriteAtlas.getSpriteFrame(path);
                if (frame) {
                    this._deliver(frame, index);
                    continue;
                }
                this._deps.logWarn(`${label}: Can't load sprite '${path}' from sprite atlas. `
                    + `Will try to load single texture.`);
            }
            this._loadOne(index, path);
        }
    }

    private _loadOne(index: number, path: string): void {
        const desc = findTexture(this._deps.bundleName, path);
        if (!desc) {
            this._fail(index, `${this._label}: Can't find texture '${path}'.`);
            return;
        }
        this._details[index].uuid = desc.uuid;

        const preloaded = this._deps.preloaded && this._deps.preloaded.lookup(desc.uuid);
        if (preloaded) {
            if (preloaded.frame) {
                this._deliver(preloaded.frame, index);
            } else {
                this._details[index].failure = preloaded.diagnostic;
                this._settle(index);
            }
            return;
        }

        if (this._deps.isEditor) {
            this._loadByUuid(index, path, desc);
        } else {
            this._loadFromBundle(index, path, desc);
        }
    }

    private _loadByUuid(index: number, path: string, desc: TextureDesc): void {
        const { engine } = this._deps;
        const label = this._label;
        this._deps.assetManager.loadAny(desc.uuid, (err, asset) => {
            if (!this._accept()) return;
            if (err) {
                this._fail(index, `${label}: Can't load texture '${path}'. ${err}`);
            } else if (!asset) {
                this._fail(index, `${label}: Can't load texture '${path}'. No asset.`);
            } else if (asset instanceof engine.ImageAsset) {
                this._deliver(wrapImage(engine, asset), index);
            } else if (asset instanceof engine.Texture2D) {
                this._deliver(wrapTexture(engine, asset), index);
            } else if (asset instanceof engine.SpriteFrame) {
                this._deliver(asset, index);
            } else {
                this._fail(index, `${label}: Unknown texture type provided '${path}'.`);
            }
        });
    }

    private _loadFromBundle(index: number, path: string, desc: TextureDesc): void {
        const { engine, bundleName } = this._deps;
        const label = this._label;
        this._withBundle((bundle, bundleErr) => {
            if (!this._accept()) return;
            if (!bundle) {
                this._fail(index, `${label}: failed to load bundle '${bundleName}'. ${bundleErr}`);
                return;
            }
            const prefix = getTexturesPrefix(bundleName);
            const bundlePath = (prefix !== undefined ? prefix : '') + desc.path;

            const asImage = (spriteFrameErr: unknown, textureErr: unknown) => {
                bundle.load(bundlePath, engine.ImageAsset, (err, imageAsset) => {
                    if (!this._accept()) return;
                    if (err || !imageAsset) {
                        this._fail(index,
                            `${label}: Can't load spriteFrame '${path}'. ${spriteFrameErr}\n` +
                            `Can't load texture '${path}'. ${textureErr}\n` +
                            `Can't load imageAsset '${path}'. ${err}`);
                        return;
                    }
                    this._deliver(wrapImage(engine, imageAsset), index);
                });
            };

            const asTexture = (spriteFrameErr: unknown) => {
                bundle.load(bundlePath + '/texture', engine.Texture2D, (err, texture) => {
                    if (!this._accept()) return;
                    if (err || !texture) {
                        asImage(spriteFrameErr, err);
                        return;
                    }
                    this._deliver(wrapTexture(engine, texture), index);
                });
            };

            bundle.load(bundlePath + '/spriteFrame', engine.SpriteFrame, (err, spriteFrame) => {
                if (!this._accept()) return;
                if (err || !spriteFrame) {
                    asTexture(err);
                    return;
                }
                this._deliver(spriteFrame, index);
            });
        });
    }

    /**
     * Run `cb` with the bundle: the resident one when it is loaded (keyed by
     * name, so a changed Bundle Name is honoured), else one load shared by
     * every texture of this effect.
     */
    private _withBundle(cb: (bundle: TextureBundleLike | null, err: unknown) => void): void {
        if (!this._bundle) this._bundle = this._deps.assetManager.getBundle(this._deps.bundleName);
        if (this._bundle) {
            cb(this._bundle, null);
            return;
        }
        // Queued BEFORE the request: a fake or resident bundle may answer inline.
        this._bundleWaiters.push(cb);
        if (this._bundleRequested) return;
        this._bundleRequested = true;

        this._deps.assetManager.loadBundle(this._deps.bundleName, (err, bundle) => {
            // Not gated on _accept(): every waiter re-checks it itself.
            if (!err && bundle) this._bundle = bundle;
            const waiters = this._bundleWaiters;
            this._bundleWaiters = [];
            for (let i = 0; i < waiters.length; ++i) waiters[i](this._bundle, err);
        });
    }

    /** Silently drops callbacks of an abandoned or outlived load. */
    private _accept(): boolean {
        if (this._finished) return false;
        return this._deps.isAlive();
    }

    private _deliver(frame: any, index: number): void {
        if (this._settled[index]) {
            // An engine calling back twice: the second wrapper has no taker.
            if (frame !== this._frames[index]) discardFrame(frame);
            return;
        }
        this._frames[index] = frame;
        this._settle(index);
    }

    /** One texture failed; the others still load. */
    private _fail(index: number, message: string): void {
        if (this._settled[index]) return;
        this._details[index].failure = message;
        this._deps.logError(message);
        this._settle(index);
    }

    private _settle(index: number): void {
        this._settled[index] = true;
        if (--this._remaining === 0) this._finish();
    }

    private _finish(): void {
        if (this._finished) return;
        this._finished = true;
        if (!this._deps.isAlive()) {
            this._discardAll();
            return;
        }
        try {
            this._deps.onLoaded(this._frames, this._details);
        } finally {
            // Whatever the receiver did not take has no owner now.
            this._discardAll();
        }
    }

    private _discardAll(): void {
        for (let i = 0; i < this._frames.length; ++i) discardFrame(this._frames[i]);
    }
}
