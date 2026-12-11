# NeutrinoParticles GPU33 for Cocos Creator 3

Cocos Creator 3.8 extension for [NeutrinoParticles](https://neutrinoparticles.com)
GPU33 effects: particle effects simulated and drawn entirely on the GPU.

## Requirements

- **Cocos Creator 3.8.x** (verified on 3.8.8; other minor versions are not supported). With the custom (builtin) render pipeline —
  the default of new 3.8 projects — **3.8.4 or newer**; the legacy pipeline works
  on every 3.8.x.
- **Web platforms with WebGL2.** Enable WebGL2 in *Project Settings → Feature
  Cropping*: new 3.8.8 projects have it off. Native builds and WebGL1 are not
  supported: the extension logs one error and the effects draw nothing; the game
  keeps running.
- Effects sorted by depth need the `EXT_color_buffer_float` and
  `EXT_float_blend` WebGL extensions (desktop browsers and most mobile ones);
  without them such an effect logs an error and is not drawn.

## Installation

The extension must end up in the `extensions` folder of your project, in a folder
named `neutrinoparticles-gpu33` (its `package.json` at
`extensions/neutrinoparticles-gpu33/package.json`):

- **From git:** in your project folder run
  `git clone https://gitlab.com/neutrinoparticles/neutrinoparticles-gpu33-cocos3.git extensions/neutrinoparticles-gpu33`.
- **From the package:** create the folder `extensions/neutrinoparticles-gpu33` and unpack
  `neutrinoparticles-gpu33.zip` into it. The package has no top folder of its own: unpacked
  straight into `extensions/`, its files land beside other extensions and Creator does not
  see it.

Restart Cocos Creator, then enable the extension in *Extension → Extension Manager →
Project* if it is not enabled yet.

The extension coexists with the NeutrinoParticles JS 1.1 extension
(`neutrinoparticles-v1_1`): each keeps its own folder in the project.

## Project structure

When the extension loads, it creates:

```
your-cocos-project/
└── assets/
    └── neutrinoparticles-gpu33/
        ├── <project>_main.npproj  # NeutrinoParticles Editor project, exports GPU33 here
        ├── particles/             # Your effects (.nped)
        ├── exported_effects/      # Exported effects (.shader)
        ├── components/            # Generated components, one per exported effect
        ├── textures/              # Effect textures (+ textures.pac, an auto atlas)
        ├── textures.ts            # Generated textures database
        └── runtime/               # The runtime, synced from the extension
```

Open the `.npproj` in the NeutrinoParticles Editor, create effects in
`particles/`, put their textures into `textures/` and export: the project is set
up to export GPU33 into `exported_effects/`. For every exported `.shader` the
extension generates a component in `components/` within a couple of seconds, and
removes it when the export goes away. Components are regenerated when an effect is
exported again or the extension is updated; *Develop → NeutrinoParticles GPU33 →
Regenerate Neutrino GPU33 Components* forces it.

### Textures in a build

A build loads an effect's textures from an asset bundle, which the component loads
on demand. The extension picks the bundle from where the effect folder lives, and
prints the choice in the console (`... loads its textures from bundle '...'`):

- **The folder is outside any bundle** (the default `assets/neutrinoparticles-gpu33`):
  the extension marks its `textures/` folder as a bundle of its own, named
  `neutrinoparticles-gpu33-textures-<hash>`. The `main` bundle cannot serve the
  textures: Cocos does not record their paths there, and does not even pack a
  texture no scene uses. Keep the mark: without it a release build draws nothing.
  You may rename the bundle in the folder's properties; the extension keeps your name.
- **The folder is inside a bundle** (for example `assets/level1/neutrinoparticles-gpu33`,
  with `level1` marked *Is Bundle*): textures load from that bundle. Load the bundle
  (`assetManager.loadBundle`) before using its effects: their components live in it.

Cocos does not support a bundle inside a bundle, so the extension refuses to
generate anything for an effect folder with two bundles on its path, or with its
`textures/` folder marked as a bundle inside another bundle, and says why. Keep one
effect folder per bundle: the runtime keeps one textures database per bundle, so for
two effect folders in one bundle nothing is generated until they are moved apart.

Do not put an effect folder inside `resources`: Cocos loads that bundle before the
main one, so the components there cannot import the runtime and the game fails to
start in a release build.

### Textures from another bundle

Two component properties redirect one effect's textures, for example to a bundle of
level-specific or localized art:

- **Bundle Name**: the textures come from the `textures/` folder of the effect
  folder that lives in this bundle, instead of the effect's own. **The bundle must be
  loaded** (`assetManager.loadBundle`) **before the component is enabled**: a bundle
  registers its textures with the runtime when it loads, and the component does not
  load it for you. Naming a bundle that is not loaded does not break the effect: it
  logs one warning (`bundle '...' has no registered textures database, so '...' is used
  instead`) and draws with its own textures.
- **Textures Prefix Path**: a prefix put before every texture name the effect asks
  for, inside the same `textures/` folder. With `variant/`, the texture `spark.png` is
  taken from `textures/variant/spark.png`. It is a prefix of the name, not a path
  within the bundle: do not repeat the effect folder in it, and end it with `/` to
  name a subfolder.

A **Sprite Atlas** set on the component comes first: a texture the atlas has is
taken from it, and only the others from the bundle.

## Using an effect

Add the generated component (*Add Component → Renderers → NeutrinoParticles GPU33 →
&lt;effect&gt;*) to a node. The effect starts with the node and runs in the editor's
Scene view as well.

| Property | Meaning |
|---|---|
| **Pipeline Mode** | `Auto` (default): 2D under a Canvas (any `RenderRoot2D`), 3D otherwise. `Screen 2D` / `World 3D` force one (`NeutrinoGpuPipelineMode.SCREEN_2D` / `WORLD_3D` from code). |
| **World Parent** | Particles simulate in the space of this node: moving it moves them all. Empty: world space, particles stay where they were emitted. |
| **Paused** | Freezes the simulation; the effect still follows its node. |
| **Sprite Atlas** | Takes the effect's textures from this atlas first. |
| **Bundle Name** / **Textures Prefix Path** | Where the textures are loaded from, when not the effect's own folder: see [Textures from another bundle](#textures-from-another-bundle). |
| **Bounds Half Extent** | 3D only: the box used for culling and for the depth order among transparent objects. |

From a script, `restart()` starts the effect anew from the node's current place.
`director.pause()` freezes every effect, as it does Cocos particles.

### From a script

The component has the methods of the PIXI GPU33 `Effect`:

| Method | Meaning |
|---|---|
| `setPropertyInAllEmitters(name, value)` | Sets an emitter property in every emitter that has it. `value`: a number, or an array of 2–4 numbers (a quaternion as `[w, x, y, z]`). |
| `setPropertyInEmitter(emitterName, name, value)` | The same in one emitter; take its name from `enumerateEmitterProperties()` (effects exported with DESC v3+). |
| `getPropertyFromAllEmitters(name, arity)` | The value in the first emitter that has it (`arity` 1–4). |
| `enumerateEmitterProperties()` | Every property: `{ emitterName, name, arity, default }`. `[]` until the effect is built. |
| `pauseGenerators()` / `unpauseGenerators()` | No new particles; the live ones play out. |
| `resetPosition()` | Takes the node's current place as a new start (a teleport, no trail between). |
| `restart()` | Starts the effect anew from the node's current place. |
| `trackNumParticles(on)` / `getNumParticles()` | Exact particle count, read back from the GPU a few frames late (`-1` until known). Untracked: the number of emitters with live particles. |
| `hasActiveParticles()` | `false` once every emitter reports no live particle; `true` while the effect is being built. |

The effect is built asynchronously (the core, then its textures) and rebuilt when
**Pipeline Mode** or its atlas changes. Properties, paused generators and tracking set
at any time — in `onLoad`/`start` too — are kept by the component and applied to every
build from its first frame, and kept through `restart()`. A set value reaches the
simulation on the next frame: `getPropertyFromAllEmitters` returns it from then on
(before the build, it returns the value set for all emitters). The setters pass
strings to the core: call them when a value changes, not every frame.

### 3D

The effect is a transparent object of the scene: it takes its place in the
transparent queue by the engine's rules (priority, then material, then depth) and is hidden by
opaque geometry in front of it (depth test without depth write). Every camera that
sees the node's layer draws it, render textures included, each with its own sort
order of particles.

### 2D (UI)

Under a Canvas the effect is drawn by the UI batcher in sibling order, between the
sprites around it, clipped by masks (nested ones too) and ordered by `Sorting2D`.
One unit of the effect is one design pixel.

- The node needs a layer the Canvas camera sees, usually `UI_2D`. A node moved from
  a 3D scene keeps `DEFAULT`, and the Canvas camera skips it: nothing is drawn, and
  the console warns once (*"no camera sees the layer of node ..."*). (The component's
  **Pipeline Mode** is a different setting.)
- A node holds one renderer: the effect cannot share its node with a Sprite, a
  Label or another effect. Use child nodes.
- `UIOpacity` and the component colour do not tint the effect; an opacity of 0
  hides it.
- Moving the node itself under or out of a Canvas switches the path. Moving one of
  its ancestors does not; disable and enable the component after such a move.

### Sorted effects

An effect that sorts its particles (by depth or age) draws nothing for its first
few frames after it starts, restarts or a camera starts drawing it: the sort result
arrives from the GPU with a delay of a few frames.

### Colour and HDR

Particles are written with their colours as exported, like the PIXI integrations
and the editor's preview. With the HDR output of the builtin pipeline
(`ENABLE_FLOAT_OUTPUT`) they pass the same tone mapping as the scene but look
brighter than stock materials, which convert sRGB textures and apply their own
output processing.

## The core: WebAssembly or asm.js

The runtime uses the WebAssembly core by default. *Develop → NeutrinoParticles
GPU33 → Use asm.js Core* switches the project to the asm.js core (for platforms
without WebAssembly); *Use WebAssembly Core* switches back. The choice is saved in
the project and takes effect after the scene or the preview reloads. Only the
selected core is copied into the project, so the game carries one.

## Troubleshooting

- *"WebGL2 is required"* — enable WebGL2 in Feature Cropping, or the platform
  (native, WebGL1) is not supported.
- *"the custom render pipeline is not supported by this engine version"* — update
  to Creator 3.8.4 or newer, or switch the project to the legacy pipeline.
- *"... is not a GPU33 export"* — the file in `exported_effects/` was not made by
  the GPU33 exporter; export it again from the provided `.npproj`.
- An effect not drawn in a black preview — check that some camera's visibility
  includes the node's layer.
- *"Bundle ... doesn't contain ..."* / *"the effect is not built: texture N is not
  loaded"* in a build, while the editor shows the effect — the textures are not in a
  bundle: see [Textures in a build](#textures-in-a-build). Open the project in
  Creator once after updating the extension so that it marks the folder, then build.
- *"'default' is not exported by .../npgpu.umd.js"* when building, or the effects
  never start in the editor — the project's `package.json` has `"type": "module"`
  (a leftover of a migrated Cocos Creator 2.x project). It changes how Creator packs
  `.js` files and breaks the core's UMD import: remove the line and restart Creator.
