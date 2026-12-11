// Which render path a GPU33 component takes (#429 TDD §4.11), and what its UI
// submission looked like. cc-free.

import { cameraSeesUiBatch } from './CameraVisibility';

/** Render path of the effect. AUTO: 2D under a RenderRoot2D (a Canvas is one), 3D otherwise. */
export enum NeutrinoGpuPipelineMode {
    AUTO = 0,
    /** The UI batcher: sibling order and masks, no depth. */
    SCREEN_2D = 1,
    /** The render scene: transparent queue, depth test. */
    WORLD_3D = 2,
}

interface TreeNode {
    parent: TreeNode | null;
}

/** The nearest node, itself first, for which `rootOf` gives a UI root; null if none. Cold. */
export function findUiRoot<N extends TreeNode, R>(node: N | null, rootOf: (n: N) => R | null): R | null {
    for (let n: N | null = node; n; n = n.parent as N | null) {
        const root = rootOf(n);
        if (root) return root;
    }
    return null;
}

export function resolveUi(mode: NeutrinoGpuPipelineMode, uiRoot: object | null): boolean {
    return mode === NeutrinoGpuPipelineMode.SCREEN_2D || (mode === NeutrinoGpuPipelineMode.AUTO && uiRoot !== null);
}

/**
 * The last submission of a 2D effect to the UI batcher, as the batch carries it:
 * the render scene it went to, the node layer (the batch's visFlags) and the frame.
 */
export class UiSubmission {
    scene: object | null = null;
    layer = 0;
    frame = -1;
    /** Consecutive submitted frames no camera saw. */
    unseenFrames = 0;
    /** The no-camera warning was given; kept across builds (once per component). */
    warned = false;

    reset(): void {
        this.scene = null;
        this.layer = 0;
        this.frame = -1;
        this.unseenFrames = 0;
    }
}

/** What the no-camera watch reads of a camera. */
export interface UiCameraLike {
    scene: object | null;
    visibility: number;
}

/**
 * Submitted frames a 2D effect may go unseen by every camera before the warning:
 * a camera can join the list a frame after the effect.
 */
export const UNSEEN_UI_WARN_FRAMES = 30;

/**
 * One frame of the watch for a 2D effect no camera sees (its node layer outside
 * every camera's visibility: it draws nothing). True once the warning is due; the
 * caller warns and sets `warned`, which ends the watch. Hot.
 */
export function watchUiVisibility(ui: UiSubmission, cameras: ReadonlyArray<UiCameraLike>, frame: number): boolean {
    if (ui.warned || ui.frame !== frame) return false;
    for (let c = 0; c < cameras.length; c++) {
        const cam = cameras[c];
        if (cameraSeesUiBatch(cam.scene, cam.visibility, ui.scene, ui.layer)) {
            ui.unseenFrames = 0;
            return false;
        }
    }
    return ++ui.unseenFrames >= UNSEEN_UI_WARN_FRAMES;
}
