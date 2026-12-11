// Copy of js/v1.1/runtime/cocos/extension/runtime-src/NeutrinoTexturesDatabase.ts (#429 R17): keep in sync.
// The textures database registry of CC3 effects.
//
// Moved out of NeutrinoContext (#393 R10) so that the texture loader can stay
// `cc`-free and be tested under jest, as CC2's NeutrinoTexturesDatabase is.
// NeutrinoContext keeps its static API — every generated textures.ts calls
// NeutrinoContext.registerTexturesDatabase — and delegates here.

/** One texture asset as the generated textures.ts lists it. */
export interface TextureDesc {
    /** Editor-mode asset UUID. */
    uuid: string;
    /** Path inside the bundle, WITHOUT the file extension. */
    path: string;
}

export interface ResolvedBundle {
    /** The bundle to actually load from. */
    bundleName: string;
    /** A message worth showing the user once, or null when all is well. */
    warning: string | null;
}

const _databases: Map<string, TextureDesc[]> = new Map();
const _prefixes: Map<string, string> = new Map();

export function registerTexturesDatabase(bundleName: string, textures: TextureDesc[], prefix?: string) {
    _databases.set(bundleName, textures);
    if (prefix !== undefined) {
        _prefixes.set(bundleName, prefix);
    }
}

export function getTexturesDatabase(bundleName: string): TextureDesc[] | undefined {
    return _databases.get(bundleName);
}

export function getTexturesPrefix(bundleName: string): string | undefined {
    return _prefixes.get(bundleName);
}

/** Strip a trailing file extension: '1.png' -> '1'. */
export function stripExtension(name: string): string {
    return name.replace(/\.[^/.]+$/, '');
}

/** The entry of `bundleName` whose path is `path` (prefixed, no extension). */
export function findTexture(bundleName: string, path: string): TextureDesc | null {
    const db = getTexturesDatabase(bundleName);
    if (!db) return null;
    for (let i = 0; i < db.length; ++i) {
        if (db[i] && db[i].path === path) return db[i];
    }
    return null;
}

/**
 * Decide which bundle an effect loads its textures from.
 *
 * Three inputs collapse to ONE answer, used for both the textures database
 * and the bundle itself: the Inspector override, the bundle the codegen
 * derived from where the effect lives, and what is actually registered.
 *
 * WHY ONE ANSWER. The component used to honour an override for the bundle
 * while quietly taking the effect's own database when the override had
 * none registered — descriptors from one bundle, loading from another. In
 * a build that is per-texture errors naming no cause.
 *
 * WHY A FALLBACK RATHER THAN AN ERROR. Falling back to the effect's own
 * bundle keeps it drawing and says, once, what was ignored. Mirrors CC2
 * (cocos2 NeutrinoTexturesDatabase.resolveBundleName).
 *
 * Keys on the DATABASE entry, not the prefix: prefixes live in a separate
 * map here, where an absent prefix and an empty one look alike.
 */
export function resolveBundleName(
    override: string | null | undefined,
    defaultBundleName: string): ResolvedBundle {
    // Trimmed: an Inspector field is trivially left holding a stray space,
    // and a name made of whitespace can never match a registered bundle.
    const wanted = (override || '').trim();

    if (wanted) {
        if (getTexturesDatabase(wanted)) {
            return { bundleName: wanted, warning: null };
        }
        // The fallback is only a fallback if it exists. Saying "'X' is used
        // instead" while X is equally unregistered sends the user to check
        // the wrong thing.
        if (!getTexturesDatabase(defaultBundleName)) {
            return {
                bundleName: defaultBundleName,
                warning: `neither bundle '${wanted}' (from this component's `
                    + `Bundle Name) nor '${defaultBundleName}' (this effect's own `
                    + `bundle) has a registered textures database, so no texture `
                    + `can be found. Make sure the effect's textures are imported.`,
            };
        }
        return {
            bundleName: defaultBundleName,
            warning: `bundle '${wanted}' has no registered textures database, `
                + `so '${defaultBundleName}' is used instead. Check the component's `
                + `Bundle Name, or make sure that bundle's textures are imported.`,
        };
    }

    if (getTexturesDatabase(defaultBundleName)) {
        return { bundleName: defaultBundleName, warning: null };
    }
    // Nothing registered under either name: what a missing or unloaded
    // textures.ts looks like, reported rather than passed through silently.
    return {
        bundleName: defaultBundleName,
        warning: `no textures database is registered for bundle `
            + `'${defaultBundleName}'. Make sure the effect's textures are `
            + `imported and that its generated textures.ts is loaded.`,
    };
}
