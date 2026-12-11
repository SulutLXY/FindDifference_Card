// Where an effect simulates and how it is drawn (#429 TDD §4.7).
//
// W is the node's world matrix, P the world matrix of `worldParent` (identity
// when unset), L = P^-1 * W with translation t, rotation q and scale s.
//   - simulation: position t / s (per axis; a zero scale component divides by
//     nothing), rotation q in the core's w, x, y, z order;
//   - render and preRender model: M = P * scaling(s). The scale divided out of
//     the position comes back through the model; translation and rotation are
//     not applied twice.
// Matrices are 16 numbers, column-major (Cocos Mat4 m00..m15). Hot: no
// allocations after construction.

export class Placement {
    // Simulation position and rotation (w, x, y, z).
    px = 0; py = 0; pz = 0;
    qw = 1; qx = 0; qy = 0; qz = 0;
    /** The render model M, column-major. */
    readonly model = new Float64Array(16);

    private readonly _l = new Float64Array(16);
    private readonly _pInv = new Float64Array(16);

    /** `parent` null: P = identity. Returns false when P is singular (nothing is updated). */
    compute(world: ArrayLike<number>, parent: ArrayLike<number> | null): boolean {
        const l = this._l;
        if (parent) {
            if (!invertAffine(parent, this._pInv)) return false;
            multiply(this._pInv, world, l);
        } else {
            for (let i = 0; i < 16; i++) l[i] = world[i];
        }

        let sx = length3(l[0], l[1], l[2]);
        const sy = length3(l[4], l[5], l[6]);
        const sz = length3(l[8], l[9], l[10]);
        // A mirroring L keeps a proper rotation: the reflection goes to the x scale.
        if (det3(l) < 0) sx = -sx;

        this.px = sx !== 0 ? l[12] / sx : l[12];
        this.py = sy !== 0 ? l[13] / sy : l[13];
        this.pz = sz !== 0 ? l[14] / sz : l[14];
        this._rotation(l, sx, sy, sz);

        const m = this.model;
        if (parent) {
            for (let c = 0; c < 4; c++) {
                const k = c === 0 ? sx : c === 1 ? sy : c === 2 ? sz : 1;
                for (let r = 0; r < 4; r++) m[c * 4 + r] = parent[c * 4 + r] * k;
            }
        } else {
            m.fill(0);
            m[0] = sx; m[5] = sy; m[10] = sz; m[15] = 1;
        }
        return true;
    }

    private _rotation(l: Float64Array, sx: number, sy: number, sz: number): void {
        const ix = sx !== 0 ? 1 / sx : 0, iy = sy !== 0 ? 1 / sy : 0, iz = sz !== 0 ? 1 / sz : 0;
        const m00 = l[0] * ix, m10 = l[1] * ix, m20 = l[2] * ix;
        const m01 = l[4] * iy, m11 = l[5] * iy, m21 = l[6] * iy;
        const m02 = l[8] * iz, m12 = l[9] * iz, m22 = l[10] * iz;
        const trace = m00 + m11 + m22;
        let w: number, x: number, y: number, z: number;
        if (trace > 0) {
            const s = 0.5 / Math.sqrt(trace + 1);
            w = 0.25 / s; x = (m21 - m12) * s; y = (m02 - m20) * s; z = (m10 - m01) * s;
        } else if (m00 > m11 && m00 > m22) {
            const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
            w = (m21 - m12) / s; x = 0.25 * s; y = (m01 + m10) / s; z = (m02 + m20) / s;
        } else if (m11 > m22) {
            const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
            w = (m02 - m20) / s; x = (m01 + m10) / s; y = 0.25 * s; z = (m12 + m21) / s;
        } else {
            const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
            w = (m10 - m01) / s; x = (m02 + m20) / s; y = (m12 + m21) / s; z = 0.25 * s;
        }
        const n = Math.sqrt(w * w + x * x + y * y + z * z);
        if (n === 0 || !isFinite(n)) {
            this.qw = 1; this.qx = 0; this.qy = 0; this.qz = 0;
            return;
        }
        this.qw = w / n; this.qx = x / n; this.qy = y / n; this.qz = z / n;
    }
}

// Not Math.hypot: V8 collects its arguments into a heap array (measured, R11).
function length3(x: number, y: number, z: number): number {
    return Math.sqrt(x * x + y * y + z * z);
}

function det3(m: ArrayLike<number>): number {
    return m[0] * (m[5] * m[10] - m[9] * m[6])
        - m[4] * (m[1] * m[10] - m[9] * m[2])
        + m[8] * (m[1] * m[6] - m[5] * m[2]);
}

// Inverse of an affine matrix (last row 0, 0, 0, 1).
function invertAffine(a: ArrayLike<number>, out: Float64Array): boolean {
    const d = det3(a);
    if (d === 0 || !isFinite(d)) return false;
    const id = 1 / d;
    const a00 = a[0], a01 = a[4], a02 = a[8];
    const a10 = a[1], a11 = a[5], a12 = a[9];
    const a20 = a[2], a21 = a[6], a22 = a[10];
    const b00 = (a11 * a22 - a12 * a21) * id, b01 = (a02 * a21 - a01 * a22) * id, b02 = (a01 * a12 - a02 * a11) * id;
    const b10 = (a12 * a20 - a10 * a22) * id, b11 = (a00 * a22 - a02 * a20) * id, b12 = (a02 * a10 - a00 * a12) * id;
    const b20 = (a10 * a21 - a11 * a20) * id, b21 = (a01 * a20 - a00 * a21) * id, b22 = (a00 * a11 - a01 * a10) * id;
    const tx = a[12], ty = a[13], tz = a[14];
    out[0] = b00; out[1] = b10; out[2] = b20; out[3] = 0;
    out[4] = b01; out[5] = b11; out[6] = b21; out[7] = 0;
    out[8] = b02; out[9] = b12; out[10] = b22; out[11] = 0;
    out[12] = -(b00 * tx + b01 * ty + b02 * tz);
    out[13] = -(b10 * tx + b11 * ty + b12 * tz);
    out[14] = -(b20 * tx + b21 * ty + b22 * tz);
    out[15] = 1;
    return true;
}

function multiply(a: ArrayLike<number>, b: ArrayLike<number>, out: Float64Array): void {
    for (let c = 0; c < 4; c++) {
        const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
        for (let r = 0; r < 4; r++) {
            out[c * 4 + r] = a[r] * b0 + a[4 + r] * b1 + a[8 + r] * b2 + a[12 + r] * b3;
        }
    }
}
