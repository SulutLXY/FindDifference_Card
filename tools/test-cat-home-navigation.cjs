const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const ts = require(process.env.TYPESCRIPT_PATH || 'D:/CocosCreator/v3.8.8/resources/resources/3d/engine/node_modules/typescript');
const compile = text => ts.transpileModule(text, {compilerOptions: {target: ts.ScriptTarget.ES2020,
    module: ts.ModuleKind.CommonJS, experimentalDecorators: true}}).outputText;
const tick = () => new Promise(setImmediate);
class Vec3 {constructor(x=1,y=1,z=1) {Object.assign(this,{x,y,z});} clone() {return new Vec3(this.x,this.y,this.z);}}
class Label {}
class Sprite {isValid = true; grayscale = false;}
class Button {interactable = true;}
class BlockInputEvents {}
class Node {
    static EventType = {TOUCH_END:'end'};
    constructor(name) {this.name = name; this.children = []; this.components = new Map(); this.active = true; this.isValid = true; this.scale = new Vec3();}
    get activeInHierarchy() {return this.active && (!this.parent || this.parent.activeInHierarchy);}
    set parent(value) {this._parent = value; value.children.push(this);}
    get parent() {return this._parent;}
    getChildByName(name) {return this.children.find(child => child.name === name);}
    getComponent(type) {return this.components.get(type);}
    getComponentInChildren(type) {return this.getComponent(type) || this.children.map(c=>c.getComponentInChildren(type)).find(Boolean);}
    getComponentsInChildren(type) {return [...(this.getComponent(type)?[this.getComponent(type)]:[]),...this.children.flatMap(c=>c.getComponentsInChildren(type))];}
    addComponent(type) {const c = new type(); c.node = this; this.components.set(type, c); return c;}
    setSiblingIndex() {}
    on(type, action) {this.press = action;}
    setScale(value) {this.scale = value;}
    setPosition() {}
    destroy() {this.isValid = false; this.active = false;}
}
const deep = (node, name) => node.name === name ? node : node.children.map(child => deep(child, name)).find(Boolean);
let currentFlow;
class UIScreen {
    get flow() {return currentFlow;}
    isValid = true;
    wireButton(bound, name, callback) {const node = bound || deep(this.node, name); assert.ok(node, name); node.press = callback;}
    findChildDeep(root,name) {return deep(root,name);}
    buttonTouchHandler(node, callback) {return callback;}
    open() {this.node.active = true; if (!this.loaded) {this.loaded = true; this.onLoad?.();} this.onOpen?.();}
    close() {this.node.active = false; this.onClose?.();}
    onDisable() {}
    onDestroy() {}
}
const exportsCat = {};
const env = {PREVIEW:false};
let now = Date.parse('2026-12-02T12:00:00+08:00');
class TestDate extends Date {static now() {return now;}}
vm.runInNewContext(compile(fs.readFileSync('assets/scripts/cat-home/CatHomeScreen.ts', 'utf8')), {exports: exportsCat,
    Date:TestDate, require: name => name === 'cc/env' ? env : name === 'cc' ? {Node, Label, Sprite, Button, Vec3, instantiate,
        BlockInputEvents, Tween: {stopAllByTarget() {}}, tween: () => ({to() {return this;},start() {}}),
        _decorator: {ccclass: () => c => c, property: () => () => {}}} : {UIScreen}});
const {CatHomeScreen} = exportsCat;
const source = fs.readFileSync('assets/scripts/GameFlow.ts', 'utf8');
const tree = ts.createSourceFile('flow.ts', source, ts.ScriptTarget.Latest, true);
const names = ['_catHome','_catHomePending','_catHomePrefab','showCatHome','_ensureCatHome','_switchTo',
    '_cancelSecondaryNavigation','_disposeSecondaryPages'];
const body = tree.statements.find(ts.isClassDeclaration).members.filter(m => names.includes(m.name?.getText(tree))).map(m => m.getText(tree)).join('\n');
const catFile = 'assets/CatHomeSources/prefabs/pages/CatHomeScreen.prefab';
const original = fs.readFileSync(catFile, 'utf8');
const lobby = JSON.parse(fs.readFileSync('assets/LobbySources/prefabs/LobbyScreen.prefab', 'utf8'));
assert.ok(lobby.some(x => x.__type__ === 'cc.Node' && x._name === 'BtnCat'));
const lobbyScript = fs.readFileSync('assets/scripts/ui/LobbyScreen.ts','utf8');
assert.match(lobbyScript, /wireButton\(this.btnCat, 'BtnCat', [\s\S]*?this.flow.showCatHome\(\)/);
let instances = 0;
function instantiate(prefab) {
    if (prefab instanceof Node) {const n = new Node(prefab.name); return n;}
    const file = prefab?.path ? 'assets/CatHomeSources/' + prefab.path + '.prefab' : catFile;
    if (file === catFile) instances++;
    const data = JSON.parse(fs.readFileSync(file,'utf8'));
    function make(id) {const entry = data[id], n = new Node(entry._name); n.active = entry._active;
        for(const ref of entry._components){const c=data[ref.__id__];if(c.__type__==='cc.Label')n.addComponent(Label).string=c._string;
            if(c.__type__==='cc.Sprite')n.addComponent(Sprite).grayscale=c._useGrayscale;
            if(c.__type__==='cc.Button')n.addComponent(Button);}
        for (const child of entry._children) make(child.__id__).parent = n; return n;}
    return make(data[0].data.__id__);
}
class Prefab {refs = 0; addRef() {this.refs++;} decRef() {assert.ok(this.refs > 0); this.refs--;}}
const Flow = vm.runInNewContext(compile(`class Flow {${body}};Flow;`), {CatHomeScreen, instantiate, Prefab, console: {warn() {}}});
function fixture() {
    const f = new Flow(), queue = [], logs = [], canvas = new Node('Canvas'), screens = new Node('Screens'); screens.parent = canvas;
    currentFlow = f;
    f.node = new Node('GameFlow'); f.node.parent = canvas;
    f.isValid = true; f.feed = {isPreview: false}; f.platform = {interstitialBusy: false}; f.save = {data:{}};
    const lobby = new UIScreen(); lobby.node = new Node('Lobby'); lobby.node.parent = screens; f.lobby = lobby;
    f._secondaryNavigationVersion = 0; f._secondaryDisposed = false;
    f._secondaryPrefabs = new Map(); f._secondaryIdleSeconds = new Map(); f._retiredPagePrefabs = [];
    f._loadingNode = new Node('Loading'); f._loadingNode.parent = screens; f._loadingNode.active = false;
    f._levelLoadVersion = 0; f._stopResultTone = f._releaseChapterComboClips = () => {};
    f._playPageMusic = () => {}; f._prioritizeAssetDownloads = names => logs.push(names.join(','));
    f._setLoadingProgress = () => {}; f.toast = text => logs.push(text);
    f._contentBundles = {async use(name, action) {assert.equal(name,'CatHomeSources'); return action({load(request, type, done) {
        assert.equal(request,'prefabs/pages/CatHomeScreen'); assert.equal(type,Prefab); queue.push(done);
    }});}};
    f.returnToLobby = () => f._switchTo(lobby);
    return {f, queue, logs, async finish(error = null) {const p = new Prefab(); queue.shift()(error, error ? undefined : p); await tick(); return p;}};
}
(async () => {
    const a = fixture(); assert.equal(a.queue.length,0,'No startup download');
    const first = a.f.showCatHome(), duplicate = a.f.showCatHome();
    assert.equal(a.queue.length,1,'Duplicate clicks share one remote prefab load');
    assert.equal(a.f._loadingNode.active,true);
    const prefab = await a.finish(); await Promise.all([first,duplicate]);
    const page = a.f._catHome;
    assert.equal(page.node.activeInHierarchy,true); assert.equal(a.f.lobby.node.active,false);
    assert.equal(a.f._loadingNode.active,false); assert.equal(prefab.refs,1);
    deep(page.node,'BtnBack').press(); assert.equal(a.f.lobby.node.active,true); assert.equal(page.node.active,false);
    await a.f.showCatHome(); assert.equal(a.queue.length,0); assert.equal(a.f._catHome,page,'Reopen reuses authored page');
    a.f.returnToLobby(); a.f._disposeSecondaryPages(); assert.equal(page.node.isValid,false); assert.equal(prefab.refs,0);

    const b = fixture(); const failed = b.f.showCatHome(); await b.finish(Error('offline')); await failed;
    assert.equal(b.f.lobby.node.active,true); assert.equal(b.f._loadingNode.active,false);
    assert.match(b.logs.at(-1),/加载失败/); assert.equal(b.f._catHomePending,null);
    const retry = b.f.showCatHome(); await b.finish(); await retry; assert.ok(b.f._catHome.node.active);

    const c = fixture(); const stale = c.f.showCatHome(); c.f.returnToLobby(); await c.finish(); await stale;
    assert.equal(c.f.lobby.node.active,true); assert.equal(c.f._catHome.node.active,false,'Late load must not hijack navigation');
    await c.f.showCatHome(); assert.equal(c.f._catHome.node.active,true);

    const d = fixture(); const dying = d.f.showCatHome(); d.f._disposeSecondaryPages();
    const deadPrefab = await d.finish(); await dying;
    assert.equal(deadPrefab.refs,0); assert.equal(d.f._catHome,null); assert.equal(d.logs.some(x=>/加载失败/.test(x)),false);
    const late = fixture(); const closing = late.f.showCatHome(); const retained = new Prefab();
    late.queue.shift()(null,retained); assert.equal(retained.refs,1);
    late.f._disposeSecondaryPages(); await closing;
    assert.equal(retained.refs,0,'Dispose after asset callback but before instantiate must release retained prefab');
    const e = fixture(); e.f.feed.isPreview = true; await e.f.showCatHome(); assert.equal(e.queue.length,0);
    e.f.feed.isPreview = false; e.f.platform.interstitialBusy = true; await e.f.showCatHome(); assert.equal(e.queue.length,0);
    assert.equal(fs.readFileSync(catFile,'utf8'),original,'Designer layout remains unchanged');
    assert.equal(instances,3,'Only successful live loads instantiate pages');
    const storage = new Map(); let fail = false;
    const saveModule = {};
    vm.runInNewContext(compile(fs.readFileSync('assets/scripts/services/SaveService.ts','utf8')), {exports:saveModule, Date:TestDate, console:{warn(){}},
        require:()=>({sys:{localStorage:{getItem:k=>storage.get(k),setItem(k,v){if(fail)throw Error('disk');storage.set(k,v);}}}})});
    const ui = fixture(); ui.f.save = new saveModule.SaveService();
    const retainedViews = [];
    ui.f.loadCatHomePrefab = async path => {const prefab = new Prefab();prefab.path=path;prefab.addRef();retainedViews.push(prefab);return prefab;};
    const opening = ui.f.showCatHome();await ui.finish();await opening;const screen=ui.f._catHome;
    const previousSave=JSON.stringify(ui.f.save.data);
    deep(screen.node,'BtnFeed').press(); assert.match(deep(screen.node,'CatStatus').getComponent(Label).string,/吃起/);
    deep(screen.node,'BtnPet').press(); assert.match(deep(screen.node,'CatStatus').getComponent(Label).string,/呼噜/);
    assert.equal(JSON.stringify(ui.f.save.data),previousSave,'Interactions do not change currency/inventory');
    let stopped={};deep(screen.node,'BtnCatSelect').press(stopped);await tick();assert.equal(stopped.propagationStopped,true);
    const cats=screen._views.get('cats');assert.equal(cats.active,true);
    deep(cats,'CatCard5').press();assert.equal(screen._selected,'CatCard1','Authored lock remains locked');
    deep(cats,'CatCard2').press();assert.equal(screen._selected,'CatCard2');
    fail=true;deep(cats,'BtnConfirm').press();fail=false;
    assert.equal(ui.f.save.data.catHomeSelection,undefined,'Failed writes do not change selection');assert.equal(cats.active,true);
    deep(cats,'BtnConfirm').press();assert.equal(ui.f.save.data.catHomeSelection,'CatCard2');assert.equal(cats.active,false);
    assert.equal(new saveModule.SaveService().data.catHomeSelection,'CatCard2','Choice survives restart');
    assert.match(deep(screen.node,'CatStatus').getComponent(Label).string,/团子/);
    deep(screen.node,'BtnPostcards').press();await tick();assert.equal(cats.active,true,'Album opens cat collection');
    deep(cats,'BtnClose').press();
    deep(screen.node,'Placeholder').press();await tick();const travel=screen._views.get('travel');
    assert.equal(travel.active,true);assert.equal(deep(screen.node,'Room').active,true,'Travel is a modal over the room');
    deep(travel,'BtnBack').press();assert.equal(travel.active,false);assert.equal(deep(screen.node,'Room').active,true);
    deep(screen.node,'BtnPrepareTravel').press();await tick();assert.equal(travel.active,true);
    const money=ui.f.save.data.energy, hints=ui.f.save.data.freeHints;
    fail=true;deep(travel,'BtnStartTravel').press();fail=false;
    assert.equal(ui.f.save.data.catHomeTravel,undefined,'Failed trip save leaves modal open');assert.equal(travel.active,true);
    deep(travel,'BtnStartTravel').press();assert.equal(travel.active,false);
    const trip=ui.f.save.data.catHomeTravel;assert.equal(trip.catId,'CatCard2');assert.ok(trip.endAt-now>=4*3600000 && trip.endAt-now<=8*3600000);
    assert.equal(new saveModule.SaveService().data.catHomeTravel.endAt,trip.endAt,'Persist absolute end time for offline/restart');
    assert.equal(ui.f.save.startHomeTravel(100),false,'No duplicate trips');
    const prepare=deep(screen.node,'BtnPrepareTravel');assert.equal(prepare.getComponent(Button).interactable,false);
    assert.ok(prepare.getComponentsInChildren(Sprite).every(sprite=>sprite.grayscale));
    assert.equal(deep(prepare,'Label').getComponent(Label).string,'准备旅行','Main caption remains separate');
    const timer=deep(prepare,'TravelCountdown');assert.match(timer.getComponent(Label).string,/旅行中 \d\d:\d\d:\d\d/);
    assert.equal(deep(screen.node,'BtnCompleteTravel').active,false,'Release build hides debug completion');
    deep(screen.node,'BtnCompleteTravel').press();assert.equal(ui.f.save.data.catHomeTravel.endAt,trip.endAt,'Release callback cannot skip trip');
    now+=61000;screen.update(.3);assert.match(timer.getComponent(Label).string,/旅行中/);
    env.PREVIEW=true;screen.update(.3);assert.equal(deep(screen.node,'BtnCompleteTravel').active,true);
    fail=true;deep(screen.node,'BtnCompleteTravel').press();fail=false;assert.equal(ui.f.save.data.catHomeTravel.endAt,trip.endAt);
    deep(screen.node,'BtnCompleteTravel').press();await tick();const reward=screen._views.get('reward');
    assert.equal(reward.active,true,'Preview immediate completion opens result modal');
    assert.equal(deep(reward,'RewardsRoot').active,false,'No placeholder rewards granted');
    fail=true;deep(reward,'BtnClaim').press();fail=false;assert.equal(reward.active,true,'Failed acknowledgement remains retryable');
    deep(reward,'BtnClaim').press();assert.equal(ui.f.save.data.catHomeTravel,undefined);
    assert.equal(reward.active,false);assert.equal(prepare.getComponent(Button).interactable,true);assert.equal(timer.active,false);
    assert.equal(ui.f.save.data.energy,money);assert.equal(ui.f.save.data.freeHints,hints,'Travel confirmation does not grant economy rewards');
    assert.equal(ui.f.save.acknowledgeHomeTravel(),false,'Cannot acknowledge twice');
    env.PREVIEW=false;await screen._open('travel');deep(travel,'BtnStartTravel').press();
    now=ui.f.save.data.catHomeTravel.endAt+1;
    screen.onClose();screen.onOpen();await tick();assert.equal(reward.active,true,'Return after offline completion opens result');
    deep(reward,'button_close').press();assert.equal(ui.f.save.data.catHomeTravel,undefined);
    assert.equal(ui.f.save.startHomeTravel(-1),false);
    screen.onClose();assert.equal(travel.active,false);assert.equal(deep(screen.node,'PageTitle').active,false,'Restore authored hidden nodes');
    screen.onDestroy();assert.ok(retainedViews.every(p=>p.refs===0),'Nested prefab references released');
    console.log('PASS cat home: actual BtnCat/BtnBack names, authored layout, lazy remote load, reuse, deduplication, failure/retry, stale navigation, destruction/ref cleanup and preview/ad guards');
    console.log('PASS cat interactions/travel: modal overlay, separate disabled countdown, persistent/offline completion, preview-only skip, result dismissal, failed writes/retry, no economic rewards, choice/feedback and cleanup');
})().catch(error=>{console.error(error);process.exitCode=1;});
