// UV remap of an effect texture that is a Cocos SpriteFrame (#429 TDD §4.6).
//
// The core maps an effect UV (u, v) to the texture through a 2x3 affine stored
// column-major: u' = r0*u + r2*v + r4, v' = r1*u + r3*v + r5 (the layout of
// pixi8 EffectModel's `remapping`). Effect UV (0,0) is the bottom-left of the
// image, (1,0) the bottom-right, (0,1) the top-left.
//
// SpriteFrame.uv holds the frame corners in texture space (v = 0 is the image
// top: Cocos uploads without flipY) in the order bottom-left, bottom-right,
// top-left, top-right of the frame as displayed — for rotated and flipped frames
// too (sprite-frame.ts _calculateUV). So the affine is read off three corners:
// rotation and flips need no case analysis. Trim offsets are ignored, as in PIXI.

/** The remap of a whole, unrotated texture: PIXI's default [w, 0, 0, -h, px, py + h]. */
export const IDENTITY_REMAP: readonly number[] = [1, 0, 0, -1, 0, 1];

export function remapFromSpriteFrameUv(uv: ArrayLike<number>): number[] {
    const u0 = uv[0], v0 = uv[1];
    return [uv[2] - u0, uv[3] - v0, uv[4] - u0, uv[5] - v0, u0, v0];
}
