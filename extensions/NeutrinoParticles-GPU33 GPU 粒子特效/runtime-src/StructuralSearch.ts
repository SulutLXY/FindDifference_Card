// Bounded structural search over an engine object graph (#429 TDD §4.5, R13).
//
// Used to reach the custom pipeline's executor internals, whose holder fields are
// private and mangled. Walks own DATA properties only (getters are never invoked:
// they may allocate, throw or have side effects), skips typed arrays and buffers,
// and stops at depth/node/edge limits. A match must be unique — two candidates mean the
// shape is not the one this host was written for, which fails closed.

export interface SearchLimits {
    /** Levels below the root that are searched (the root is level 0). */
    maxDepth: number;
    maxNodes: number;
    maxEdges: number;
}

export interface SearchResult<T> {
    found: T | null;
    /** Matches seen (the search stops at the second one). */
    matches: number;
    nodes: number;
    edges: number;
    /** Why `found` is null: 'not-found' | 'ambiguous' | 'limit'. */
    reason: string;
}

// The executor pools sit 3 levels below root.customPipeline (_executor._context.pools);
// measured on 3.8.8, a breadth-first walk without a depth bound exhausts 20000
// nodes before reaching them.
export const DEFAULT_LIMITS: SearchLimits = { maxDepth: 4, maxNodes: 50000, maxEdges: 500000 };

export function findUnique<T extends object>(
    root: unknown, isMatch: (o: object) => boolean, limits: SearchLimits = DEFAULT_LIMITS,
): SearchResult<T> {
    const seen = new Set<object>();
    const queue: object[] = [];
    const depth: number[] = [];
    let head = 0, edges = 0, matches = 0;
    let found: object | null = null;
    if (isWalkable(root)) { queue.push(root as object); depth.push(0); seen.add(root as object); }

    while (head < queue.length) {
        const d = depth[head];
        const o = queue[head++];
        let match = false;
        try { match = isMatch(o); } catch { match = false; }
        if (match) {
            if (++matches > 1) return { found: null, matches, nodes: seen.size, edges, reason: 'ambiguous' };
            found = o;
            continue;   // a match's own subgraph is not searched
        }
        if (d >= limits.maxDepth) continue;
        const values = ownDataValues(o);
        for (const v of values) {
            if (++edges > limits.maxEdges) return { found: null, matches, nodes: seen.size, edges, reason: 'limit' };
            if (!isWalkable(v) || seen.has(v as object)) continue;
            if (seen.size >= limits.maxNodes) return { found: null, matches, nodes: seen.size, edges, reason: 'limit' };
            seen.add(v as object);
            queue.push(v as object);
            depth.push(d + 1);
        }
    }
    return { found: found as T | null, matches, nodes: seen.size, edges, reason: found ? '' : 'not-found' };
}

/** True if `o` has an own data property `name` (accessors do not count). */
export function hasOwnData(o: object, name: string): boolean {
    const d = Object.getOwnPropertyDescriptor(o, name);
    return !!d && 'value' in d;
}

function isWalkable(v: unknown): boolean {
    return v !== null && typeof v === 'object' && !ArrayBuffer.isView(v) && !(v instanceof ArrayBuffer);
}

function ownDataValues(o: object): unknown[] {
    const out: unknown[] = [];
    if (o instanceof Map) {
        for (const v of o.values()) out.push(v);
        return out;
    }
    let names: string[];
    try { names = Object.getOwnPropertyNames(o); } catch { return out; }
    for (const n of names) {
        let d: PropertyDescriptor | undefined;
        try { d = Object.getOwnPropertyDescriptor(o, n); } catch { continue; }
        if (d && 'value' in d) out.push(d.value);
    }
    return out;
}

/** The public shape of the custom pipeline executor's DeviceRenderScene, 3.8.4-3.8.8. */
const SCENE_GETTERS = ['blit', 'sceneData', 'sceneID', 'camera'];
const SCENE_METHODS = ['init', 'preRecord', 'postRecord', 'record'];

export interface SceneRecordAdapter {
    /** DeviceRenderScene.prototype — `record` is patched there. */
    prototype: object;
    /** How it was found, for diagnostics. */
    search: SearchResult<object>;
}

/**
 * Finds DeviceRenderScene.prototype from `root.customPipeline` (#429 §4.5): the
 * executor's pools object (own data `deviceScenePool`), the pool's public `data`
 * array, a prototype shared by every element with the expected public shape.
 * Throws with the reason if any step does not hold.
 */
export function findSceneRecordAdapter(customPipeline: unknown, limits: SearchLimits = DEFAULT_LIMITS): SceneRecordAdapter {
    const search = findUnique<object>(customPipeline, (o) => hasOwnData(o, 'deviceScenePool'), limits);
    if (!search.found) throw new Error(`executor pools ${search.reason} (nodes ${search.nodes}, edges ${search.edges})`);
    const pool = (search.found as any).deviceScenePool;
    const data = pool && pool.data;   // RecyclePool's public getter
    if (!Array.isArray(data) || data.length === 0) throw new Error('deviceScenePool.data is not a non-empty array');
    const proto = Object.getPrototypeOf(data[0]);
    for (const e of data) {
        if (e && Object.getPrototypeOf(e) !== proto) throw new Error('deviceScenePool elements do not share a prototype');
    }
    for (const g of SCENE_GETTERS) {
        const d = Object.getOwnPropertyDescriptor(proto, g);
        if (!d || typeof d.get !== 'function') throw new Error(`scene record shape: no getter ${g}`);
    }
    for (const m of SCENE_METHODS) {
        const d = Object.getOwnPropertyDescriptor(proto, m);
        if (!d || typeof d.value !== 'function') throw new Error(`scene record shape: no method ${m}`);
    }
    return { prototype: proto, search };
}
