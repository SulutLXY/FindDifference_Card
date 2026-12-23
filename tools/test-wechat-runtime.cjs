'use strict';
// SDK doubles validate request/cleanup behavior; no real ads, uploads or sharing.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const compile = text => ts.transpileModule(text, { compilerOptions: {
    target: ts.ScriptTarget.ES2018, module: ts.ModuleKind.CommonJS,
} }).outputText;
const source = fs.readFileSync(path.join(root, 'assets/scripts/services/PlatformService.ts'), 'utf8');
const tick = () => new Promise(setImmediate);
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

function fixture({ kind = 'wechat', configured = true, rewardOnAnyClose = false } = {}) {
    const timers = new Map(), shares = [], menu = new Set(), ads = [];
    let nextTimer = 0, created = 0, destroyed = 0, shows = 0, loads = 0;
    const makeAd = () => {
        const closes = new Set(), errors = new Set();
        const ad = {
            closes, errors,
            onClose(fn) { closes.add(fn); }, offClose(fn) { closes.delete(fn); },
            onError(fn) { errors.add(fn); }, offError(fn) { errors.delete(fn); },
            show() { shows++; return Promise.resolve(); },
            load() { loads++; return Promise.resolve(); },
            destroy() { destroyed++; },
            close(value) { for (const fn of [...closes]) fn(value); },
            error(value) { for (const fn of [...errors]) fn(value); },
        };
        ads.push(ad); return ad;
    };
    const wx = {
        createRewardedVideoAd(options) { assert.equal(options.adUnitId, 'wx-reward'); created++; return makeAd(); },
        showShareMenu(options) { assert.deepEqual(Array.from(options.menus), ['shareAppMessage']); },
        onShareAppMessage(fn) { menu.add(fn); }, offShareAppMessage(fn) { menu.delete(fn); },
        shareAppMessage(options) { shares.push(options); },
    };
    const exports = {};
    vm.runInNewContext(compile(source), {
        exports, globalThis: { wx, tt: { createRewardedVideoAd() { throw Error('Wrong SDK'); } } },
        console: { info() {}, warn() {}, error() {} },
        setTimeout(fn) { const id = ++nextTimer; timers.set(id, fn); return id; }, clearTimeout(id) { timers.delete(id); },
        require: name => name === 'cc/env' ? { WECHAT: kind === 'wechat', HTML5: kind === 'h5' }
            : name.includes('Sidebar') ? { SidebarService: class {} } : { PlayerInfoService: class {} },
    });
    const p = new exports.PlatformService();
    const config = { adsEnabled: true, wechatRewardedAdUnitId: configured ? 'wx-reward' : '', rewardOnAnyClose };
    p.configure(config);
    return { p, wx, config, ads, menu, shares, timers,
        created: () => created, destroyed: () => destroyed, shows: () => shows, loads: () => loads,
        timeout() { for (const [id, fn] of [...timers]) { timers.delete(id); fn(); } },
    };
}

async function main() {
    let f = fixture();
    for (const outcome of [{ isEnded: true }, { isEnded: false }, undefined, { isEnded: 'true' }]) {
        const pending = f.p.showRewardedAd('hint'), ad = f.ads[0];
        assert.equal(f.created(), 1, 'Reuse WeChat singleton');
        assert.equal(ad.closes.size, 1); assert.equal(ad.errors.size, 1);
        assert.equal((await f.p.showRewardedAd('energy')).completed, false, 'Reject concurrent requests');
        ad.close(outcome);
        const result = await pending;
        assert.equal(result.completed, outcome?.isEnded === true); assert.equal(result.simulated, false);
        assert.equal(ad.closes.size + ad.errors.size + f.timers.size, 0);
    }
    f.p.dispose(); assert.equal(f.destroyed(), 1); assert.equal(f.menu.size, 0);
    assert.equal((await f.p.showRewardedAd('hint')).completed, false);

    f = fixture({ rewardOnAnyClose: true });
    let pending = f.p.showRewardedAd('hint'); f.ads[0].close({ isEnded: false });
    assert.equal((await pending).completed, false, 'Legacy option must not grant unfinished WeChat rewards');
    pending = f.p.showRewardedAd('hint'); f.ads[0].close(); assert.equal((await pending).completed, false);
    f.p.dispose();

    // Use one ad to retry show -> load -> show. Rejections and throws must always settle.
    for (const mode of ['retry', 'load-reject', 'load-throw', 'show-again-reject', 'show-throw', 'missing-load']) {
        f = fixture(); pending = f.p.showRewardedAd('hint'); f.ads[0].close({ isEnded: false }); await pending;
        const ad = f.ads[0]; let attempts = 0;
        ad.show = () => {
            attempts++;
            if (mode === 'show-throw') throw Error('show-crash');
            return attempts === 1 || mode === 'show-again-reject' ? Promise.reject(Error('show-failed')) : Promise.resolve();
        };
        if (mode === 'load-reject') ad.load = () => Promise.reject(Error('load-failed'));
        if (mode === 'load-throw') ad.load = () => { throw Error('load-crash'); };
        if (mode === 'missing-load') delete ad.load;
        pending = f.p.showRewardedAd('revive'); await tick();
        if (mode === 'retry') {
            assert.equal(attempts, 2); assert.equal(f.loads(), 1);
            assert.equal(f.timers.size, 0, 'A shown video has no loading timeout');
            f.timeout(); ad.close({ isEnded: true }); assert.equal((await pending).completed, true);
        } else assert.equal((await pending).completed, false, mode);
        assert.equal(f.p._rewardedBusy, false); assert.equal(ad.closes.size + ad.errors.size + f.timers.size, 0);
        f.p.dispose();
    }

    // A timed-out or cancelled load must never show after the old promise resolves.
    for (const cancel of ['timeout', 'dispose', 'config']) {
        f = fixture(); pending = f.p.showRewardedAd('hint'); f.ads[0].close({ isEnded: false }); await pending;
        const ad = f.ads[0], load = deferred(); let attempts = 0;
        ad.show = () => { attempts++; return Promise.reject(Error('not-ready')); };
        ad.load = () => load.promise;
        pending = f.p.showRewardedAd('hint'); await tick();
        if (cancel === 'timeout') f.timeout();
        else if (cancel === 'dispose') f.p.dispose();
        else f.p.configure({ wechatRewardedAdUnitId: '' });
        assert.equal((await pending).completed, false);
        assert.equal(f.destroyed(), 1); assert.equal(ad.closes.size + ad.errors.size, 0);
        load.resolve(); await tick(); assert.equal(attempts, 1, 'Late load cannot resurrect a cancelled request');
        if (cancel === 'timeout') {
            pending = f.p.showRewardedAd('hint'); assert.equal(f.created(), 2);
            f.ads[1].close({ isEnded: true }); assert.equal((await pending).completed, true);
        }
        f.p.dispose();
    }

    f = fixture(); pending = f.p.showRewardedAd('hint');
    const oldClose = [...f.ads[0].closes][0];
    f.ads[0].error({ errMsg: 'network' }); oldClose({ isEnded: true });
    assert.equal((await pending).completed, false, 'Late close cannot override an error');
    pending = f.p.showRewardedAd('hint'); oldClose({ isEnded: true });
    assert.equal(f.p._rewardedBusy, true, 'Old callback cannot finish a new request');
    await tick(); f.timeout(); assert.equal(f.destroyed(), 0, 'No timeout while actually watching');
    f.ads[0].close({ isEnded: true }); assert.equal((await pending).completed, true); f.p.dispose();

    f = fixture(); f.wx.createRewardedVideoAd = () => null;
    assert.equal((await f.p.showRewardedAd('hint')).completed, false); assert.equal(f.timers.size, 0); f.p.dispose();
    f = fixture(); pending = f.p.showRewardedAd('hint'); f.timeout();
    assert.equal((await pending).completed, false, 'Pending show times out without rewards'); f.p.dispose();
    for (const mode of ['missing-id', 'unsupported', 'preview']) {
        f = fixture({ configured: mode !== 'missing-id' });
        if (mode === 'unsupported') f.wx.canIUse = () => false;
        if (mode === 'preview') f.p.canUseInteractiveFeatures = () => false;
        assert.equal((await f.p.showRewardedAd('hint')).completed, false); assert.equal(f.created(), 0); f.p.dispose();
    }

    // Real GameFlow method: no stock/unlock callback until the actual completed close.
    const tree = ts.createSourceFile('GameFlow.ts', fs.readFileSync(path.join(root, 'assets/scripts/GameFlow.ts'), 'utf8'), ts.ScriptTarget.Latest, true);
    const body = tree.statements.find(ts.isClassDeclaration).members.find(m => m.name?.getText(tree) === 'requestReward').getText(tree);
    const Flow = vm.runInNewContext(compile(`class Flow { ${body} }; Flow;`), { console });
    f = fixture(); const flow = new Flow(); let rewards = 0;
    Object.assign(flow, { platform: f.p, _isPaused: false, _isGameOver: false, toast() {} });
    for (const completed of [false, true]) {
        pending = flow.requestReward('hint', () => rewards++);
        assert.equal(flow._isPaused, true); assert.equal(rewards, 0);
        await flow.requestReward('hint', () => { throw Error('Duplicate reward'); });
        f.ads[0].close({ isEnded: completed }); await pending;
        assert.equal(rewards, Number(completed)); assert.equal(flow._isPaused, false); assert.equal(flow._rewardPending, false);
    }
    flow._isPaused = true;
    pending = flow.requestReward('unlock-level', () => rewards++); f.ads[0].error({ errMsg: 'offline' }); await pending;
    assert.equal(flow._isPaused, true); assert.equal(rewards, 1); f.p.dispose();

    f = fixture(); f.p.configure(f.config); assert.equal(f.menu.size, 1, 'Do not duplicate menu handlers');
    const key = 'bei-jing/第1关 & test=1'; f.p.shareLevelKey = () => key;
    const data = [...f.menu][0]();
    assert.equal(new URLSearchParams(data.query).get('level'), key);
    assert.equal(new URLSearchParams(data.query).get('from'), 'share');
    assert.equal(f.p.share(key), true); assert.equal(f.shares[0].query, data.query);
    f.p.shareLevelKey = () => 'next/2'; assert.equal(new URLSearchParams([...f.menu][0]().query).get('level'), 'next/2');
    assert.equal(f.created(), 0, 'Share must not show an ad or grant rewards');
    f.wx.shareAppMessage = () => { throw Error('SDK-crash'); }; assert.equal(f.p.share(key), false);
    f.p.dispose(); f.p.dispose(); assert.equal(f.menu.size, 0); assert.equal(f.p.share(key), false);
    f = fixture(); f.wx.offShareAppMessage = () => { throw Error('cleanup-crash'); }; f.p.dispose();
    f = fixture({ kind: 'h5' }); assert.equal(f.menu.size, 0);
    assert.equal((await f.p.showRewardedAd('hint')).simulated, true); assert.equal(f.created(), 0); f.p.dispose();
    console.log('PASS: WeChat singleton/cleanup, complete/cancel/error, bounded retry, timeout/disposal/config cancellation, stale callbacks, business rewards, menu/button sharing and H5 isolation.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
