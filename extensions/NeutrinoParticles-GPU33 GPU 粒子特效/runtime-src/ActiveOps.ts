// Ends the GL operations a failed core call may leave running (#429 R12, §4.10):
// an active transform feedback and the current queries. The state mirror
// restores bindings, not operations, and the engine's next draw must not run
// inside them. Cold path (failures only): getParameter/getQuery allocate.

const GL_TRANSFORM_FEEDBACK_ACTIVE = 0x8E24;
const GL_CURRENT_QUERY = 0x8865;
const QUERY_TARGETS = [
    0x8C2F,   // ANY_SAMPLES_PASSED
    0x8D6A,   // ANY_SAMPLES_PASSED_CONSERVATIVE
    0x8C88,   // TRANSFORM_FEEDBACK_PRIMITIVES_WRITTEN
];

/** Returns how many operations it ended. */
export function endActiveOps(gl: WebGL2RenderingContext): number {
    let ended = 0;
    if (gl.getParameter(GL_TRANSFORM_FEEDBACK_ACTIVE)) {
        gl.endTransformFeedback();
        ended++;
    }
    for (const target of QUERY_TARGETS) {
        if (gl.getQuery(target, GL_CURRENT_QUERY)) {
            gl.endQuery(target);
            ended++;
        }
    }
    return ended;
}
