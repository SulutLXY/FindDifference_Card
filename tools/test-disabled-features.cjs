'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const config = JSON.parse(read('assets/resources/configs/platform-config.json'));
const compile = source => ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018,
} }).outputText;
function methods(file, names, globals = {}) {
    const tree = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
    const members = tree.statements.find(ts.isClassDeclaration).members;
    const body = members.filter(m => names.includes(m.name?.getText(tree))).map(m => m.getText(tree)).join('\n');
    return vm.runInNewContext(compile(`class Test { ${body} }; Test;`), globals);
}
function platform(kind) {
    let nativeCalls = 0;
    const forbidden = () => { nativeCalls++; throw Error('Disabled SDK called'); };
    const sdk = { createRewardedVideoAd: forbidden, createInterstitialAd: forbidden,
        login: forbidden, getImRankList: forbidden, setImRankData: forbidden,
        addShortcut: forbidden, showFavoriteGuide: forbidden };
    const exports = {};
    vm.runInNewContext(compile(read('assets/scripts/services/PlatformService.ts')), {
        exports, console: { info() {}, warn() {}, error() {} }, setTimeout, clearTimeout,
        globalThis: { wx: sdk, tt: sdk },
        require: name => name === 'cc/env' ? { WECHAT: kind === 'wechat', BYTEDANCE: kind === 'douyin', HTML5: kind === 'h5' }
            : name.includes('Sidebar') ? { SidebarService: class {} } : { PlayerInfoService: class {} },
    });
    const p = new exports.PlatformService(); p.configure(config);
    return { p, nativeCalls: () => nativeCalls };
}
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]);
async function main() {
    assert.equal(config.adsEnabled, false); assert.equal(config.rankingEnabled, false);
    for (const name of ['dailySignInEnabled', 'favoriteEnabled', 'desktopEnabled', 'rewardEntriesEnabled'])
        assert.equal(config[name], false);
    const Flow = methods('assets/scripts/GameFlow.ts', ['requestReward', 'showRank', 'requestLevelUnlock',
        'requestHint', 'requestAddTime', 'unlimitedAssists', 'addTime', 'openDailySignIn', 'promptDailySignIn', 'dailySignInAvailable']);
    for (const kind of ['wechat', 'douyin', 'h5']) {
        const { p, nativeCalls } = platform(kind);
        assert.equal(p.adsEnabled, false); assert.equal(p.supportsRanking, false);
        assert.equal(p.dailySignInEnabled, false); assert.equal(p.favoriteEnabled, false);
        assert.equal(p.desktopEnabled, false); assert.equal(p.rewardEntriesEnabled, false);
        await p.addDesktop(); await p.favoriteGame(() => { throw Error('Disabled favorite guide'); });
        p.preloadInterstitial();
        await p.showInterstitial(() => { throw Error('Disabled ads must not enter presentation flow'); });
        await p.onRoundFinished(() => { throw Error('Disabled round ads'); });
        for (const placement of ['hint', 'add-time', 'revive', 'energy', 'unlock-city', 'unlock-level',
            'unlock-chapter', 'daily-sign-in', 'surprise']) {
            const result = await p.showRewardedAd(placement);
            assert.equal(result.success, false); assert.equal(result.completed, false); assert.equal(result.simulated, false);
        }
        const flow = new Flow(); Object.assign(flow, { platform: p, toast() {}, _isPaused: false,
            _isGameOver: false, _rewardPending: false, _cities: [{ levels: ['1', '2'] }],
            isCityUnlocked: () => true, isLevelUnlocked: () => false,
            _eventTips: { isValid: true, present() { throw Error('Disabled video unlock modal'); } },
            _openSecondaryPage() { throw Error('Hidden rank opened'); },
            _showNativeRank() { throw Error('Native rank opened'); },
        });
        await flow.requestReward('revive', () => { throw Error('Disabled ads cannot grant free rewards'); });
        assert.equal(flow._isPaused, false); assert.equal(flow._rewardPending, false);
        flow.showRank(); assert.equal(await flow.requestLevelUnlock(flow._cities[0], 1), false);
        assert.equal(await flow.openDailySignIn(), false);
        assert.equal(await flow.openDailySignIn(true), false);
        flow.promptDailySignIn(); assert.equal(flow.dailySignInAvailable, false);
        let hints = 0, time = 0;
        flow.game = { node: { activeInHierarchy: true }, refreshHud() {}, playAddTimeFeedback() {} };
        flow._currentLevel = { differences: [{ id: 'a' }] }; flow._foundIds = new Set(); flow._remainingTime = 60;
        flow.playHintSound = flow.playAddTimeSound = () => {};
        flow.useHint = () => hints++; flow.addTime = seconds => { time += seconds; };
        flow.save = { freeHints: 1, freeAddTimes: 1, consumeFreeHint() { this.freeHints--; return true; },
            consumeAddTime() { this.freeAddTimes--; return true; } };
        await flow.requestHint(); await flow.requestAddTime();
        assert.equal(hints, 1); assert.equal(time, 60); assert.equal(flow.save.freeHints + flow.save.freeAddTimes, 0);
        if (kind !== 'h5') {
            await flow.requestHint(); await flow.requestAddTime();
            assert.equal(hints, 1); assert.equal(time, 60, 'No rewards when stock is empty');
        }
        assert.equal(nativeCalls(), 0); p.dispose();
    }

    // Dynamic HUD refresh must not bring the video icons back when inventory is empty.
    const Screen = methods('assets/scripts/ui/GameScreen.ts', ['_refreshAssistHud'], { Label: class {} });
    const screen = new Screen(), nodes = new Map();
    for (const button of ['BtnHint', 'BtnAddTime']) {
        const parts = new Map(['icon_Tips01', 'icon_videoplay', 'Times'].map(name => [name, { active: true, getComponent() {}, getComponentInChildren() {} }]));
        nodes.set(button, parts);
    }
    screen.flow = { platform: { adsEnabled: false } };
    screen.resolveNode = (_, name) => nodes.get(name); screen.findChildDeep = (parts, name) => parts.get(name);
    screen._refreshAssistHud(false, 0, 0);
    for (const parts of nodes.values()) {
        assert.equal(parts.get('icon_videoplay').active, false); assert.equal(parts.get('icon_Tips01').active, true);
    }
    const Daily = methods('assets/scripts/ui/DailySignInModal.ts', ['_claim']);
    const daily = new Daily(); daily.flow = { platform: { adsEnabled: false } };
    await daily._claim(true); // Must return before inspecting or granting any reward.
    daily.flow.platform.dailySignInEnabled = false; await daily._claim(false);

    // Opening the lobby and late OS detection must respect the prefab, even with old config.
    const Lobby = methods('assets/scripts/ui/LobbyScreen.ts', ['onOpen', '_applyRankVisibility', '_refreshRankVisibility'], { APP_VERSION: 'test' });
    for (const authored of [false, true]) for (const supported of [undefined, true, false]) {
        let completeDetection;
        const detection = new Promise(resolve => { completeDetection = resolve; });
        const button = { active: authored }, lobbyScreen = new Lobby();
        lobbyScreen._rankEntryActive = new WeakMap(); lobbyScreen.isValid = true;
        lobbyScreen.flow = { node: { parent: null }, platform: {
            supportsRanking: supported, isHarmony: false, kind: 'wechat', detectHarmony: () => detection,
        } };
        lobbyScreen.resolveNode = () => button;
        for (const method of ['_cancelHeroRelease', '_attachDailyEntry', '_refreshLevelSelectEntry',
            '_refreshDailyEntry', 'setLabel', '_refreshContinueLabel', '_showHero']) lobbyScreen[method] = () => {};
        for (let visit = 0; visit < 3; visit++) {
            lobbyScreen.onOpen();
            assert.equal(button.active, authored && supported !== false, 'Lobby preserves authored rank visibility');
        }
        completeDetection(false); await detection; await new Promise(setImmediate);
        assert.equal(button.active, authored && supported !== false, 'Late detection must preserve hidden rank');
        lobbyScreen.flow.platform.isHarmony = true;
        await lobbyScreen._refreshRankVisibility(); assert.equal(button.active, false);
        lobbyScreen.flow.platform.isHarmony = false;
        await lobbyScreen._refreshRankVisibility();
        assert.equal(button.active, authored && supported !== false, 'Platform visibility cannot override prefab');
    }

    const Entries = methods('assets/scripts/ui/LobbyEntries.ts', ['_refreshPlatformEntries']);
    const makeNode = (name, children = []) => {
        const node = { name, children, active: true, isValid: true };
        children.forEach(child => { child.parent = node; }); return node;
    };
    const lobby = makeNode('Lobby', ['SevenDay', 'CollectGame', 'AddDesktop', 'BtnRank', 'Btncollect', 'Shar', 'Subscription'].map(name => makeNode(name)));
    const settings = makeNode('Settings', [makeNode('moneyTool', ['Gameflow', 'AddDesktop', 'Subscription'].map(name => makeNode(name)))]);
    const result = makeNode('Result', [makeNode('moneyTool', ['Gameflow', 'AddDesktop', 'Subscription'].map(name => makeNode(name)))]);
    const rootNode = makeNode('Canvas', [lobby, settings, result]);
    const entries = new Entries(); entries.flow = { platform: platform('wechat').p };
    entries._compatibilityActive = new WeakMap();
    entries._refreshPlatformEntries(rootNode);
    await new Promise(setImmediate); // Late environment detection must not reactivate hidden nodes.
    for (const name of ['SevenDay', 'CollectGame', 'AddDesktop', 'BtnRank'])
        assert.equal(lobby.children.find(node => node.name === name).active, false, name);
    assert.equal(settings.children[0].active, false); assert.equal(result.children[0].active, false);
    for (const name of ['Btncollect', 'Shar', 'Subscription'])
        assert.equal(lobby.children.find(node => node.name === name).active, true, `${name} remains available`);
    entries.flow.platform.dispose();
    const Favorite = methods('assets/scripts/ui/FavoriteGift.ts', ['refresh', '_requestFavorite', '_open']);
    const favorite = new Favorite(); favorite.flow = { platform: { favoriteEnabled: false } };
    favorite.refresh(); favorite._requestFavorite(); favorite._open();
    const Surprise = methods('assets/scripts/ui/SurpriseAssist.ts', ['_spawn']);
    const surprise = new Surprise(); surprise.flow = { platform: { adsEnabled: false } };
    surprise._spawn({ kind: 'hint', amount: 2 }); surprise._spawn({ kind: 'add-time', amount: 3 });

    // Inspect every live source prefab/scene, including each chapter-specific surprise template.
    const assets = path.join(root, 'assets'), videoIds = new Set();
    const files = walk(assets);
    for (const file of files.filter(f => /videoplay.*\.meta$/.test(f))) {
        for (const sub of Object.values(JSON.parse(fs.readFileSync(file, 'utf8')).subMetas ?? {})) videoIds.add(sub.uuid);
    }
    let hidden = 0;
    for (const file of files.filter(f => /\.(prefab|scene)$/.test(f))) {
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        const videoNodes = new Set(data.filter(x => videoIds.has(x._spriteFrame?.__uuid__)).map(x => x.node.__id__));
        data.forEach((node, i) => {
            if (node.__type__ !== 'cc.Node') return;
            if (videoNodes.has(i) || ['icon_videoplay', 'BtnRank', 'BtnRevive', 'BtnDouble', 'BtnEnergyVideo', 'BtnUnlock', 'BtnUnlockAll',
                'SevenDay', 'BtnDailySignIn', 'DailySignInEntry', 'CollectGame', 'AddDesktop', 'moneyTool'].includes(node._name)) {
                assert.equal(node._active, false, `${file}: ${node._name} must be hidden`); hidden++;
            }
        });
    }
    assert.ok(hidden > 20);
    console.log(`PASS: ads/rank/sign-in/favorite/desktop disabled; settings/result entry groups stay hidden; sharing and collection retained; no SDK/reward side effects; ${hidden} authored icons/buttons hidden.`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
