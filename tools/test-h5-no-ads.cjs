const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const ts = require(process.env.TYPESCRIPT_PATH || 'D:/CocosCreator/v3.8.8/resources/resources/3d/engine/node_modules/typescript');
const compile = source => ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018 },
}).outputText;
const platformSource = fs.readFileSync('assets/scripts/services/PlatformService.ts', 'utf8');
function platform(env, host) {
    const exports = {};
    vm.runInNewContext(compile(platformSource), {
        exports, globalThis: host, console: { info() {}, warn() {}, error() {} }, setTimeout, clearTimeout,
        require: name => name === 'cc/env' ? env : name.includes('Sidebar')
            ? { SidebarService: class {} } : { PlayerInfoService: class {} },
    });
    const p = new exports.PlatformService();
    p.configure({ adsEnabled: true, douyinRewardedAdUnitId: 'douyin', wechatRewardedAdUnitId: 'wechat', douyinInterstitialAdUnitId: 'interstitial' });
    return p;
}
const flowSource = fs.readFileSync('assets/scripts/GameFlow.ts', 'utf8');
const tree = ts.createSourceFile('GameFlow.ts', flowSource, ts.ScriptTarget.Latest, true);
const cls = tree.statements.find(ts.isClassDeclaration);
const names = ['requestReward', 'unlimitedAssists', 'requestHint', 'requestAddTime', 'addTime'];
const method = cls.members.filter(m => names.includes(m.name?.getText(tree))).map(m => m.getText(tree)).join('\n');
const Flow = vm.runInNewContext(compile(`class Flow { ${method} }; Flow;`), { console });

(async () => {
    let sdkCalls = 0;
    const fakeSdk = { createRewardedVideoAd() { sdkCalls++; throw Error('H5 must never call native ad SDK'); },
        createInterstitialAd() { sdkCalls++; throw Error('H5 must never call native ad SDK'); }, login() {} };
    // A web build must remain H5 even inside a browser exposing both SDKs.
    const h5 = platform({ HTML5: true, BYTEDANCE: false, WECHAT: false }, { tt: fakeSdk, wx: fakeSdk });
    assert.equal(h5.kind, 'h5');
    const flow = new Flow(); flow.platform = h5; flow._isPaused = false; flow._isGameOver = false;
    flow._showSimulatedAd = () => { throw Error('Simulation must not run'); };
    flow.toast = () => { throw Error('H5 should not show an ad error'); };
    let rewards = 0;
    for (const placement of ['hint', 'add-time', 'revive', 'unlock-level', 'unlock-chapter']) {
        await flow.requestReward(placement, () => rewards++);
        assert.equal(flow._isPaused, false);
    }
    assert.equal(rewards, 5);
    flow._isGameOver = true;
    await flow.requestReward('revive', () => { rewards++; flow._isGameOver = false; flow._isPaused = false; });
    assert.equal(rewards, 6); assert.equal(flow._isPaused, false);
    await h5.showInterstitial(() => { throw Error('H5 must skip interstitial checks'); }, true);
    await h5.onRoundFinished(() => true);
    assert.equal(sdkCalls, 0);

    // Empty H5 inventory stays free and unlimited.
    flow._currentLevel = { differences: [{ id: 'a' }] }; flow._foundIds = new Set();
    flow._remainingTime = 100; let hints = 0;
    flow.useHint = () => hints++;
    flow.playHintSound = flow.playAddTimeSound = () => {};
    flow.game = { node: { activeInHierarchy: true }, refreshHud() {}, playAddTimeFeedback() {} };
    flow.save = { freeHints: 0, freeAddTimes: 0, consumeFreeHint() { throw Error('Must not consume H5 stock'); },
        consumeAddTime() { throw Error('Must not consume H5 stock'); }, grantAssist() { throw Error('Must not grant H5 stock'); } };
    for (let i = 0; i < 20; i++) { await flow.requestHint(); await flow.requestAddTime(); }
    assert.equal(hints, 20); assert.equal(flow._remainingTime, 1300);
    flow._isGameOver = true;
    await flow.requestHint(); await flow.requestAddTime();
    assert.equal(hints, 20); assert.equal(flow._remainingTime, 1300, 'Game-over guard still applies');
    flow._isGameOver = false;

    // H5 must consume existing inventory before the free fallback, refreshing and persisting each use.
    const saveExports = {}; let stored = null, writeFails = false;
    vm.runInNewContext(compile(fs.readFileSync('assets/scripts/services/SaveService.ts', 'utf8')), {
        exports: saveExports, console: { warn() {} },
        require: () => ({ sys: { localStorage: {
            getItem: () => stored,
            setItem(_, value) { if (writeFails) throw Error('disk'); stored = value; },
        } } }),
    });
    flow.save = new saveExports.SaveService();
    flow.save.grantAssist('hint', 6); // Match the reported 8 hints / 2 add-time items.
    const hud = [];
    flow.game.refreshHud = () => hud.push([flow.save.freeHints, flow.save.freeAddTimes]);
    await flow.requestHint();
    assert.equal(flow.save.freeHints, 7); assert.equal(hints, 21);
    assert.deepEqual(hud.at(-1), [7, 2], 'Hint use immediately refreshes the decremented count');
    await flow.requestAddTime();
    assert.equal(flow.save.freeAddTimes, 1); assert.equal(flow._remainingTime, 1360);
    assert.deepEqual(hud.at(-1), [7, 1], 'Add-time use immediately refreshes the decremented count');
    const reloaded = new saveExports.SaveService();
    assert.equal(reloaded.freeHints, 7); assert.equal(reloaded.freeAddTimes, 1);
    writeFails = true; flow.toast = () => {};
    await flow.requestHint(); await flow.requestAddTime();
    assert.equal(flow.save.freeHints, 7); assert.equal(flow.save.freeAddTimes, 1);
    assert.equal(hints, 21); assert.equal(flow._remainingTime, 1360, 'Failed saves must not use the free H5 fallback');
    writeFails = false;
    for (let i = 0; i < 7; i++) await flow.requestHint();
    await flow.requestAddTime();
    assert.equal(flow.save.freeHints, 0); assert.equal(flow.save.freeAddTimes, 0);
    await flow.requestHint(); await flow.requestAddTime();
    assert.equal(hints, 29); assert.equal(flow._remainingTime, 1480, 'Empty H5 inventory still permits free use');
    assert.equal(sdkCalls, 0);
    hints = 20; flow._remainingTime = 1300; // Reset the counters for the native SDK scenarios below.

    // Native builds keep native reward completion/cancellation behavior.
    for (const kind of ['douyin', 'wechat']) {
        let close, created = 0;
        const sdk = { createRewardedVideoAd(options) {
            assert.equal(options.adUnitId, kind); created++;
            return { onClose: cb => { close = cb; }, onError() {}, offClose() {}, offError() {}, show: async () => {} };
        } };
        const p = platform({ HTML5: false, BYTEDANCE: kind === 'douyin', WECHAT: kind === 'wechat' }, { tt: sdk, wx: sdk });
        const instances = requests => kind === 'wechat' ? 1 : requests;
        assert.equal(p.kind, kind);
        flow.platform = p; flow._isGameOver = false; flow._isPaused = false;
        assert.equal(flow.unlimitedAssists, false);
        flow.toast = () => {};
        flow.save = { freeHints: 0, freeAddTimes: 0, consumeFreeHint: () => false, consumeAddTime: () => false, grantAssist: () => true };
        const hintAd = flow.requestHint();
        assert.equal(created, 1, 'Per-level caps removed; native assists open ads');
        close({ isEnded: false }); await hintAd;
        const timeAd = flow.requestAddTime();
        assert.equal(created, instances(2), 'No per-level cap on add-time; WeChat reuses its singleton');
        close({ isEnded: false }); await timeAd;
        assert.equal(hints, 20); assert.equal(flow._remainingTime, 1300);
        let granted = false;
        const reward = flow.requestReward('hint', () => { granted = true; });
        assert.equal(granted, false); assert.equal(created, instances(3));
        close({ isEnded: true }); await reward; assert.equal(granted, true);
        granted = false; flow.toast = () => {};
        const cancelled = flow.requestReward('hint', () => { granted = true; });
        close({ isEnded: false }); await cancelled; assert.equal(granted, false);

        // Paused gameplay blocks assists; selection unlocks still allow reward ads.
        flow._isPaused = true;
        await flow.requestReward('hint', () => { throw Error('Paused gameplay must stay blocked'); });
        assert.equal(created, instances(4));

        granted = false;
        const unlock = flow.requestReward('unlock-level', () => { granted = true; });
        assert.equal(created, instances(5), 'Level selection must allow a native video while gameplay is paused');
        await flow.requestReward('unlock-level', () => { throw Error('Duplicate unlock'); });
        assert.equal(created, instances(5));
        close({ isEnded: true }); await unlock;
        assert.equal(granted, true); assert.equal(flow._isPaused, true);
        granted = false;
        const cancelledUnlock = flow.requestReward('unlock-level', () => { granted = true; });
        close({ isEnded: false }); await cancelledUnlock;
        assert.equal(granted, false); assert.equal(flow._isPaused, true);

        granted = false;
        const chapter = flow.requestReward('unlock-chapter', () => { granted = true; });
        assert.equal(created, instances(7));
        close({ isEnded: true }); await chapter;
        assert.equal(granted, true); assert.equal(flow._isPaused, true);

        flow._isGameOver = true;
        const revive = flow.requestReward('revive', () => {});
        await flow.requestReward('revive', () => { throw Error('Duplicate revive'); });
        assert.equal(created, instances(8), 'Game-over state must not bypass the pending ad guard');
        close({ isEnded: true }); await revive;
    }
    assert.ok(!flowSource.includes('_showSimulatedAd'), 'Remove obsolete simulation UI');
    console.log('PASS: H5 consumes and persists existing stock with immediate HUD refresh, rolls back failed saves, keeps free empty-inventory use; native uncapped ads and completion/cancel behavior retained.');
})().catch(error => { console.error(error); process.exitCode = 1; });
