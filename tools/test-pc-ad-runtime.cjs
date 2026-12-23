const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const ts = require(process.env.TYPESCRIPT_PATH || 'D:/CocosCreator/v3.8.8/resources/resources/3d/engine/node_modules/typescript');
const compile = text => ts.transpileModule(text, {compilerOptions: {target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS}}).outputText;
function fixture(info = {}, scene = '', options = {}) {
    let created = 0, close, error;
    const tt = {
        getSystemInfoSync() {if (options.systemThrows) throw Error('system'); return info;},
        getLaunchOptionsSync() {if (options.launchThrows) throw Error('launch'); return {scene};},
        canIUse: () => options.supported !== false,
        createRewardedVideoAd() {created++; return {onClose(fn) {close = fn;}, onError(fn) {error = fn;},
            offClose() {}, offError() {}, show: () => Promise.resolve()};},
        createInterstitialAd() {throw Error('PC must not request an interstitial');},
    };
    const exports = {};
    vm.runInNewContext(compile(fs.readFileSync('assets/scripts/services/PlatformService.ts', 'utf8')), {
        exports, globalThis: {tt}, console: {info() {}, error() {}}, setTimeout, clearTimeout,
        require: name => name === 'cc/env' ? {BYTEDANCE: true} : name.includes('Sidebar')
            ? {SidebarService: class {}} : {PlayerInfoService: class {}},
    });
    const platform = new exports.PlatformService();
    platform.configure({ adsEnabled: true, douyinRewardedAdUnitId: 'reward', douyinInterstitialAdUnitId: 'interstitial'});
    return {platform, created: () => created, close: value => close(value), error: value => error(value)};
}
const tree = ts.createSourceFile('flow.ts', fs.readFileSync('assets/scripts/GameFlow.ts', 'utf8'), ts.ScriptTarget.Latest, true);
const body = tree.statements.find(ts.isClassDeclaration).members.filter(m => m.name?.getText(tree) === 'requestReward').map(m => m.getText(tree)).join('\n');
const Flow = vm.runInNewContext(compile(`class Flow {${body}};Flow;`), {console});
(async () => {
    for (const f of [fixture({platform: 'windows', appName: 'Douyin'}, '', {supported: false}),
        fixture({}, '029003', {systemThrows: true}), fixture({platform: 'windows', appName: 'Douyin'}, '', {launchThrows: true})]) {
        assert.equal(f.platform.pcAdRuntime, 'companion');
        const result = await f.platform.showRewardedAd('hint');
        assert.equal(result.success, true); assert.equal(result.completed, true); assert.equal(result.simulated, true);
        assert.equal(f.created(), 0, 'Companion completes without unsupported SDK mocks or a hanging onClose');
        f.platform.preloadInterstitial(); await f.platform.showInterstitial(() => true);
        const flow = new Flow(); flow.platform = f.platform; flow._isPaused = false; flow._isGameOver = false;
        flow.toast = () => {throw Error('Successful companion reward must not show an error');};
        for (const placement of ['hint', 'add-time', 'revive', 'energy', 'unlock-city', 'daily-sign-in']) {
            let rewards = 0;
            await Promise.all([flow.requestReward(placement, () => rewards++), flow.requestReward(placement, () => rewards++)]);
            assert.equal(rewards, 1, `${placement}: normal business callback exactly once`);
            assert.equal(flow._isPaused, false); assert.equal(flow._rewardPending, false);
        }
        f.platform.canUseInteractiveFeatures = () => false;
        assert.equal((await f.platform.showRewardedAd('energy')).success, false, 'Feed preview cannot claim free rewards');
        f.platform.canUseInteractiveFeatures = () => true; f.platform._interstitialBusy = true;
        assert.equal((await f.platform.showRewardedAd('energy')).success, false, 'Ad mutual exclusion remains in effect');
    }
    for (const f of [fixture({platform: 'windows', appName: 'douyin_web'}),
        fixture({platform: 'windows'}), fixture({platform: 'windows', appName: 'douyin_web'}, '029003')]) {
        assert.equal(f.platform.pcAdRuntime, 'desktop');
        const result = await f.platform.showRewardedAd('energy');
        assert.equal(result.success, false); assert.match(result.reason, /PC抖音/);
        assert.equal(f.created(), 0); f.platform.preloadInterstitial(); await f.platform.showInterstitial(() => true);
    }
    for (const name of ['ios', 'android', 'devtools']) {
        const f = fixture({platform: name, appName: 'Douyin'}, '029003');
        assert.equal(f.platform.pcAdRuntime, null, 'Mobile and IDE must keep real SDK validation');
        const pending = f.platform.showRewardedAd('hint'); assert.equal(f.created(), 1);
        f.close({isEnded: false}); assert.equal((await pending).success, false);
        const completed = f.platform.showRewardedAd('hint'); f.close({isEnded: true});
        assert.equal((await completed).simulated, false);
        const empty = f.platform.showRewardedAd('hint'); f.close(); assert.equal((await empty).success, false);
        const failed = f.platform.showRewardedAd('hint'); f.error({errMsg: 'offline'});
        assert.equal((await failed).success, false);
    }
    console.log('PASS PC ads: companion no-ad rewards, desktop unsupported, independent host detection, preview/concurrency guards, business callback once, mobile/IDE complete-cancel-error unchanged');
})().catch(error => {console.error(error); process.exitCode = 1;});
