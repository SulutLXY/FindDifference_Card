'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const ejs = require('ejs');
const { validAppId, buildOptions, checkBuild, loadConfig } = require('./wechat-dev.cjs');
const root = path.resolve(__dirname, '..');

// Exercise the real project launch template. The engine itself needs Creator;
// these SDK/engine mocks test bootstrap control flow, not real device rendering.
const template = ejs.render(fs.readFileSync(path.join(root, 'build-templates/wechatgame/game.ejs'), 'utf8'), {
    cocosTemplate: 'creator-engine-bootstrap.ejs', importMapFile: './import-map.js',
    applicationJs: './application.js', alpha: true, antialias: true, useWebgl2: false,
}, { includer: () => ({ template: '// Cocos Creator supplies the engine bootstrap at build time.' }) });

async function launch(platform, dpr, landscape = false) {
    const canvas = { width: landscape ? 2532 : 1170, height: landscape ? 1170 : 2532 };
    const frames = [], errors = [];
    let started = 0;
    class Application { init() {} start() { started++; } }
    const firstScreen = { start: async () => {}, setProgress: async () => {}, end: async () => {} };
    const context = {
        canvas, globalThis: {}, GameGlobal: { requestAnimationFrame: fn => frames.push(fn) },
        // Deliberately no window; wx exposes pixelRatio, not devicePixelRatio.
        wx: { getSystemInfoSync: () => ({ platform, screenWidth: 390, screenHeight: 844, pixelRatio: dpr }) },
        require: name => name === './first-screen' ? firstScreen : name === './import-map.js' ? { default: {} } : {},
        System: { warmup() {}, import: async name => name === 'cc' ? {} : { Application } },
        console: { error: error => errors.push(error) },
    };
    vm.runInNewContext(template, context);
    if (platform === 'android') { assert.equal(frames.length, 1); assert.equal(started, 0); frames[0](); }
    else assert.equal(frames.length, 0);
    await new Promise(setImmediate);
    assert.deepEqual(errors, []);
    assert.deepEqual(canvas, { width: 1170, height: 2532 }, 'Keep orientation fix without multiplying DPR or producing NaN');
    assert.equal(started, 1, 'Start the real template chain exactly once');
}

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'wechat-pipeline-test-'));
const write = (name, value) => {
    const file = path.join(temp, name); fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
};
const appid = 'wx0123456789abcdef';
async function main() {
    for (const platform of ['ios', 'android', 'devtools']) for (const dpr of [1, 2, 3])
        for (const landscape of [false, true]) await launch(platform, dpr, landscape);
    assert.equal(validAppId('tt0123456789abcdef'), false);
    const projectAppId = JSON.parse(fs.readFileSync(path.join(root, 'assets/resources/configs/platform-config.json'))).wechatAppId;
    assert.ok(validAppId(projectAppId));
    assert.equal(loadConfig(path.join(temp, 'missing.json')).appid, projectAppId);
    write('local.json', { appid: '' });
    assert.equal(loadConfig(path.join(temp, 'local.json')).appid, projectAppId);
    write('local.json', { appid });
    assert.equal(loadConfig(path.join(temp, 'local.json')).appid, appid);
    const projectOptions = buildOptions(root, { ...loadConfig(path.join(temp, 'missing.json')), server: 'https://example.test/wx/' }, path.join(root, 'build/test'));
    assert.equal(projectOptions.packages.wechatgame.appid, projectAppId);
    for (const file of ['config/wechat.example.json', 'build-templates/wechatgame/project.config.json'])
        assert.equal(JSON.parse(fs.readFileSync(path.join(root, file))).appid, projectAppId);
    assert.throws(() => buildOptions(root, { appid: '' }, path.join(root, 'build/test')), /AppID/);
    assert.throws(() => buildOptions(root, { appid, server: 'http://example.test/' }, path.join(root, 'build/test')), /HTTPS/);
    const options = buildOptions(root, { appid, server: 'https://example.test/wx/0.1.7' }, path.join(root, 'build/test'));
    assert.equal(options.platform, 'wechatgame');
    assert.equal(options.packages.wechatgame.appid, appid);
    assert.equal(options.server, 'https://example.test/wx/0.1.7/');
    assert.equal(options.startScene, JSON.parse(fs.readFileSync(path.join(root, 'assets/scene/game.scene.meta'))).uuid);

    const built = path.join(temp, 'wechatgame');
    assert.ok(checkBuild(built).errors.some(error => error.includes('game.js')));
    write('wechatgame/game.js', "'use strict';\n");
    write('wechatgame/game.json', { deviceOrientation: 'portrait' });
    write('wechatgame/project.config.json', { appid, compileType: 'game' });
    const settings = { engine: { platform: 'wechatgame' }, assets: {
        server: 'https://example.test/wx/', remoteBundles: ['city-test'], bundleVers: { 'city-test': 'abc12' },
    } };
    write('wechatgame/src/settings.abc12.json', settings);
    assert.ok(checkBuild(built).errors.some(error => error.includes('远程资源')));
    write('remote/city-test/config.abc12.json', { name: 'city-test' });
    assert.deepEqual(checkBuild(built, appid).errors, []);
    assert.ok(checkBuild(built, 'wx1111111111111111').errors.some(error => error.includes('不一致')));
    settings.engine.platform = 'bytedance-mini-game';
    write('wechatgame/src/settings.abc12.json', settings);
    assert.ok(checkBuild(built).errors.some(error => error.includes('platform')));
    settings.engine.platform = 'wechatgame'; settings.assets.bundleVers['city-test'] = 'different';
    write('wechatgame/src/settings.abc12.json', settings);
    assert.ok(checkBuild(built).errors.some(error => error.includes('different')));
    settings.assets.bundleVers['city-test'] = 'abc12';
    write('wechatgame/src/settings.abc12.json', settings);
    write('wechatgame/src/settings.old.json', settings);
    assert.ok(checkBuild(built).errors.some(error => error.includes('恰好一份')));
    fs.unlinkSync(path.join(built, 'src/settings.old.json'));
    write('wechatgame/project.config.json', { appid: 'tt-not-wechat', compileType: 'miniprogram' });
    assert.equal(checkBuild(built).errors.length, 2);
    console.log('PASS: 18 WeChat bootstrap cases; AppID/platform guards; matching remote versions; stale/invalid build rejection.');
}
main().catch(error => { console.error(error); process.exitCode = 1; })
    .finally(() => fs.rmSync(temp, { recursive: true, force: true }));
