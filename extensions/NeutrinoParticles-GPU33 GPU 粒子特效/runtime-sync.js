'use strict';

// Copies the runtime into the project (#429 TDD §4.8). Adapted from JS 1.1 CC3's
// runtime-sync.js: the destination gets ONE manifest — the runtime sources plus
// the selected core under a fixed name — so a core is never a stray file the
// cleanup removes and then copies back (losing the .meta Creator wrote for it).

const fs = require('fs');
const path = require('path');

const SUPPORTED_EXTENSIONS = ['.ts', '.js'];
/** The core inside the project runtime, whichever build was selected. */
const CORE_FILE = 'npgpu.umd.js';
/** The selectable cores, as scripts/sync-core.js places them in extension/cores/. */
const CORES = {
  wasm: 'npgpu.wasm.umd.js',
  asmjs: 'npgpu.asmjs.umd.js',
};

const notCancelled = () => false;

function normalizeSlashes(p) {
  return p.replace(/\\/g, '/');
}

function isSupported(rel) {
  return SUPPORTED_EXTENSIONS.includes(path.extname(rel));
}

function walkFiles(root) {
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else out.push(normalizeSlashes(path.relative(root, full)));
    }
  };
  if (fs.existsSync(root)) walk(root);
  return out;
}

/**
 * The destination files and their sources: every script of `srcRoot`, plus the
 * core `core` ('wasm' | 'asmjs') of `coresDir` as CORE_FILE. Throws on an
 * unknown or missing core: a runtime without a core imports nothing.
 */
function runtimeManifest(srcRoot, coresDir, core) {
  const coreName = CORES[core];
  if (!coreName) throw new Error(`unknown core '${core}' (expected ${Object.keys(CORES).join(' or ')})`);
  const coreSrc = path.join(coresDir, coreName);
  if (!fs.existsSync(coreSrc)) throw new Error(`the core '${coreSrc}' is missing`);
  const manifest = new Map();
  for (const rel of walkFiles(srcRoot)) {
    if (isSupported(rel) && rel !== CORE_FILE) manifest.set(rel, path.join(srcRoot, rel));
  }
  manifest.set(CORE_FILE, coreSrc);
  return manifest;
}

// A managed file goes together with the .meta Creator wrote for it.
function removeManagedFile(dst) {
  if (fs.existsSync(dst)) fs.unlinkSync(dst);
  if (fs.existsSync(dst + '.meta')) fs.unlinkSync(dst + '.meta');
}

/**
 * Brings `dstRoot` to the manifest. By CONTENT, not mtime (JS 1.1 #389: a
 * package zip pins every file to one date), and an identical file is left
 * alone, so Creator does not re-import it; a replaced file keeps its .meta.
 * Scripts in `dstRoot` outside the manifest are removed with their .meta.
 * isCancelled is checked before every write.
 */
function syncRuntime({ srcRoot, coresDir, core, dstRoot, isCancelled = notCancelled }) {
  const manifest = runtimeManifest(srcRoot, coresDir, core);
  for (const [rel, src] of manifest) {
    if (isCancelled()) return;
    const dst = path.join(dstRoot, rel);
    if (fs.existsSync(dst) && fs.readFileSync(src).equals(fs.readFileSync(dst))) continue;
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
  for (const rel of walkFiles(dstRoot)) {
    if (isCancelled()) return;
    if (isSupported(rel) && !manifest.has(rel)) removeManagedFile(path.join(dstRoot, rel));
  }
}

module.exports = {
  CORE_FILE,
  CORES,
  runtimeManifest,
  syncRuntime,
};
