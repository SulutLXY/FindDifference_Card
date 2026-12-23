'use strict';
// Real UI classes + authored prefab trees, with engine doubles. This is not a rendered Creator test.
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const assert = require('node:assert/strict'), ts = require('typescript');
const root = path.resolve(__dirname, '..');
class Component {
    isValid = true;
    get enabledInHierarchy() { return this.node.activeInHierarchy; }
    getComponent(type) { return this.node.getComponent(type); }
}
class Node {
    static EventType = { TOUCH_END: 'end', TOUCH_START: 'start' };
    constructor(name, active = true) { this.name = name; this.active = active; this.children = []; this.parts = new Map(); this.events = []; this.isValid = true; }
    set parent(value) {
        if (this._parent) this._parent.children = this._parent.children.filter(child => child !== this);
        this._parent = value; if (value) value.children.push(this);
    }
    get parent() { return this._parent; }
    get activeInHierarchy() { return this.active && (!this.parent || this.parent.activeInHierarchy); }
    getChildByName(name) { return this.children.find(child => child.name === name) ?? null; }
    getComponent(type) { return this.parts.get(type) ?? null; }
    getComponentsInChildren(type) { return [this.getComponent(type), ...this.children.flatMap(child => child.getComponentsInChildren(type))].filter(Boolean); }
    getComponentInChildren(type) { return this.getComponentsInChildren(type)[0] ?? null; }
    addComponent(type) { const part = new type(); part.node = this; this.parts.set(type, part); return part; }
    on(type, fn, owner) { this.events.push({ type, fn, owner }); }
    off(type, fn, owner) { this.events = this.events.filter(event => event.type !== type || (fn && event.fn !== fn) || (owner && event.owner !== owner)); }
    setSiblingIndex() {}
}
class Label { constructor(text = '') { this.string = text; } static Overflow = { SHRINK: 1 }; }
class Color {}
class Toggle { static EventType = { TOGGLE: 'toggle' }; }
const cc = { Component, Node, Label, Color, Toggle, BlockInputEvents: class {}, Button: class {},
    Animation: class {}, AnimationClip: class {}, Sprite: class {}, SpriteFrame: class {},
    Input: { EventType: Node.EventType }, warn() {},
    _decorator: { ccclass: () => type => type, property: () => () => {} } };
const cache = new Map(), logs = [];
const load = file => {
    file = path.resolve(root, file);
    if (cache.has(file)) return cache.get(file);
    const exports = {}; cache.set(file, exports);
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: {
        module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018, experimentalDecorators: true,
    } }).outputText, { exports, setTimeout, clearTimeout, console: { info: (...args) => logs.push(args), warn() {} }, globalThis: {},
        require: name => name === 'cc' ? cc : name === 'cc/env' ? { HTML5: true }
            : name === './SidebarGift' ? { SidebarGift: class extends Component {} }
                : load(path.resolve(path.dirname(file), name + '.ts')),
    });
    return exports;
};
const { registerGameFlow } = load('assets/scripts/ui/UIScreen.ts');
const { PlatformService } = load('assets/scripts/services/PlatformService.ts');
const { LobbyScreen } = load('assets/scripts/ui/LobbyScreen.ts');
const { LobbyEntries } = load('assets/scripts/ui/LobbyEntries.ts');
const { FavoriteGift } = load('assets/scripts/ui/FavoriteGift.ts');
const { SettingsModal } = load('assets/scripts/ui/SettingsModal.ts');
const { ResultModal } = load('assets/scripts/ui/ResultModal.ts');
const { EnergyDisplay } = load('assets/scripts/ui/EnergyDisplay.ts');
EnergyDisplay.attach = async () => {}; // Resource transport is outside this UI visibility regression.
function authored(file) {
    const data = JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')), nodes = new Map();
    data.forEach((item, index) => { if (item.__type__ === 'cc.Node') nodes.set(index, new Node(item._name, item._active)); });
    for (const [index, node] of nodes) {
        for (const ref of data[index]._children) nodes.get(ref.__id__).parent = node;
        for (const ref of data[index]._components) {
            const item = data[ref.__id__];
            if (item.__type__ === 'cc.Label') { const label = new Label(item._string); label.node = node; node.parts.set(Label, label); }
        }
    }
    return [...nodes.values()].find(node => !node.parent);
}
const find = (node, name) => node.name === name ? node : node.children.map(child => find(child, name)).find(Boolean);
const flags = ['adsEnabled', 'rankingEnabled', 'dailySignInEnabled', 'favoriteEnabled', 'desktopEnabled', 'rewardEntriesEnabled'];
const current = JSON.parse(fs.readFileSync(path.join(root, 'assets/resources/configs/platform-config.json'), 'utf8'));
const oldConfig = { douyinRewardedAdUnitId: 'legacy-ad', douyinInterstitialAdUnitId: 'legacy-interstitial' };
async function main() {
    // Before config, missing flags, explicitly undefined flags and current release config.
    for (const config of [null, oldConfig, Object.fromEntries(flags.map(name => [name, undefined])), current]) {
        const platform = new PlatformService(); if (config) platform.configure(config);
        for (const name of flags.filter(name => name !== 'rankingEnabled')) assert.equal(platform[name], false, name);
        assert.equal(platform.supportsRanking, false);
        const canvas = new Node('Canvas'), flowNode = new Node('GameFlow'); flowNode.parent = canvas;
        const home = authored('assets/LobbySources/prefabs/LobbyScreen.prefab'); home.parent = canvas;
        const settingsNode = find(authored('assets/PleyGame/prefabs/GameplaySupport.prefab'), 'Settings'); settingsNode.parent = canvas;
        const resultNode = authored('assets/PleyGame/prefabs/ResultModal.prefab'); resultNode.parent = canvas;
        const lobby = home.addComponent(LobbyScreen);
        const settings = settingsNode.addComponent(SettingsModal), result = resultNode.addComponent(ResultModal);
        const flow = { node: flowNode, platform, lobby, cities: [], save: { data: {} },
            promptDailySignIn() { assert.fail('Disabled sign-in prompted'); }, findContinueTarget: async () => null };
        registerGameFlow(flow);
        // Reproduce the screenshots: every affected entry starts active, despite the source prefab defaults.
        for (const name of ['BtnRank', 'SevenDay', 'CollectGame', 'AddDesktop']) find(home, name).active = true;
        for (const modal of [settingsNode, resultNode]) find(modal, 'moneyTool').active = true;
        lobby.onLoad(); settings.onLoad();
        const entries = canvas.getComponent(LobbyEntries); entries.start();
        canvas.getComponent(FavoriteGift).start();
        for (let visit = 0; visit < 3; visit++) {
            lobby.open(); settings.present(visit % 2 === 0);
            result.present({ win: visit % 2 === 0, stars: 2, elapsedSeconds: 10, foundCount: 1,
                level: { differences: [{}] }, canRevive: true, hasNext: true });
            await new Promise(setImmediate); // Include late platform/share detection callbacks.
            for (const name of ['BtnRank', 'SevenDay', 'CollectGame', 'AddDesktop']) assert.equal(find(home, name).active, false, name);
            for (const modal of [settingsNode, resultNode]) assert.equal(find(modal, 'moneyTool').active, false, modal.name);
            assert.equal(find(resultNode, 'BtnRevive').active, false);
            for (const name of ['Shar', 'Btncollect']) assert.equal(find(home, name).activeInHierarchy, true, `${name} retained`);
            settings.close(); result.close(); lobby.close();
        }
        const energy = new EnergyDisplay(); // Exercise the real shared energy HUD refresh too.
        energy.energyLabel = new Label(); energy.videoIcon = new Node('icon_videoplay'); energy.rewardButton = new Node('BtnEnergyVideo');
        Object.assign(flow.save, { energy: 12, energyRecoveryLimit: 15, energyRecoverySeconds: 287 });
        energy._refresh(); assert.equal(energy.videoIcon.active, false); assert.equal(energy.rewardButton.active, false);
        platform.dispose();
    }
    console.log('PASS: real UI class lifecycles with authored prefab trees, initially visible entries, pre-config/legacy/undefined/current flags, repeated lobby/settings/win/lose, async callbacks and energy video icons. Engine doubles; no rendered Creator verification.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
