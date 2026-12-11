// GPU capabilities the GPU33 core needs (#429 R14), checked once at init.
//
// The depth sort renders with blending (GL_MAX) into an RG32F target. WebGL2
// needs EXT_color_buffer_float to render to it and EXT_float_blend support to blend
// into a 32-bit float attachment. Measured (headless Chromium): with
// EXT_color_buffer_float enabled, the blend works without enabling EXT_float_blend
// explicitly — it is enabled implicitly. A GPU without EXT_float_blend support
// cannot run depth-sorted effects at all, so the host refuses them (sorting =
// false); the age sort and unsorted effects need neither.
// Cocos enables EXT_color_buffer_float itself; both are requested here anyway.

export interface Gpu33Capabilities {
    colorBufferFloat: boolean;
    floatBlend: boolean;
    maxTextureUnits: number;
    /** Depth-sorted effects can run (EffectModel.needsFloatBlend). */
    sorting: boolean;
}

const GL_MAX_COMBINED_TEXTURE_IMAGE_UNITS = 0x8B4D;

export function enableCapabilities(gl: WebGL2RenderingContext): Gpu33Capabilities {
    const colorBufferFloat = !!gl.getExtension('EXT_color_buffer_float');
    const floatBlend = !!gl.getExtension('EXT_float_blend');
    return {
        colorBufferFloat,
        floatBlend,
        maxTextureUnits: gl.getParameter(GL_MAX_COMBINED_TEXTURE_IMAGE_UNITS) as number,
        sorting: colorBufferFloat && floatBlend,
    };
}
