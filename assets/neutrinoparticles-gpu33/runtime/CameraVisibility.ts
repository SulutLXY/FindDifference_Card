// The engine's camera-model visibility test (scene-culling, legacy and custom
// pipelines alike): the camera's own render scene, then the node layer fully
// covered by the camera visibility or a visFlags bit shared with it. Frustum
// culling is not part of it. Hot: no allocations.

export function cameraSeesModel(cameraScene: object | null, visibility: number,
    modelScene: object | null, layer: number, visFlags: number): boolean {
    return cameraScene !== null && cameraScene === modelScene
        && ((visibility & layer) === layer || (visibility & visFlags) !== 0);
}

// The engine's camera-batch visibility test for UI (ui-phase, custom _recordUI):
// the camera's own render scene holds the batch, and the batch's visFlags (the
// UI node layer) share a bit with the camera visibility. Hot: no allocations.
export function cameraSeesUiBatch(cameraScene: object | null, visibility: number,
    batchScene: object | null, layer: number): boolean {
    return cameraScene !== null && cameraScene === batchScene && (visibility & layer) !== 0;
}
