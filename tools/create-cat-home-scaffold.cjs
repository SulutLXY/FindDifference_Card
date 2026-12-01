// One-time editor scaffold. Refuses to replace any folder already being edited.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const base = path.join(root, 'assets/CatHomeSources');
if (fs.existsSync(base) || fs.existsSync(base + '.meta')) throw Error('CatHomeSources already exists; edit the authored assets directly.');
const uuid = () => crypto.randomUUID();
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', {flag: 'wx'});
function folder(relative, userData = {}) {
    const target = path.join(root, relative);
    fs.mkdirSync(target, {recursive: true});
    write(target + '.meta', {ver: '1.2.0', importer: 'directory', imported: true, uuid: uuid(), files: [], subMetas: {}, userData});
    return target;
}
const profile = 'CatHomeSourcesRemote';
folder('assets/CatHomeSources', {isBundle: true, bundleName: 'CatHomeSources', priority: 7, bundleConfigID: profile});
const dirs = [
    'prefabs', 'prefabs/pages', 'prefabs/modals', 'prefabs/items', 'prefabs/room', 'prefabs/effects',
    'textures', 'textures/backgrounds', 'textures/ui', 'textures/icons', 'textures/cats', 'textures/furniture',
    'textures/food', 'textures/destinations', 'textures/postcards', 'textures/rewards',
    'audio', 'audio/bgm', 'audio/ui', 'audio/cats', 'audio/travel',
    'animations', 'animations/cats', 'animations/room', 'animations/travel',
    'effects', 'effects/particles', 'effects/textures', 'configs',
];
for (const dir of dirs) folder('assets/CatHomeSources/' + dir);
for (const dir of dirs.filter(dir => !dirs.some(other => other.startsWith(dir + '/'))))
    fs.writeFileSync(path.join(base, dir, '.gitkeep'), '');
folder('assets/scripts/cat-home');
fs.writeFileSync(path.join(root, 'assets/scripts/cat-home/.gitkeep'), '');

// Own a tiny existing neutral panel in this bundle; no dependency on gameplay/menu bundles.
const source = path.join(root, 'assets/PleyGame/Common/textures/UI_Sprite/V3/panels/BG_White.png');
const meta = JSON.parse(fs.readFileSync(source + '.meta', 'utf8'));
const old = meta.uuid, white = uuid();
const newMeta = JSON.parse(JSON.stringify(meta).replaceAll(old, white).replaceAll('BG_White', 'placeholder_panel'));
fs.copyFileSync(source, path.join(base, 'textures/ui/placeholder_panel.png'));
write(path.join(base, 'textures/ui/placeholder_panel.png.meta'), newMeta);

const authored = JSON.parse(fs.readFileSync(path.join(root, 'assets/LobbySources/prefabs/LobbyScreen.prefab'), 'utf8'));
const template = type => structuredClone(authored.find(item => item.__type__ === type));
const ref = id => ({__id__: id});
const color = (r, g, b, a = 255) => ({__type__: 'cc.Color', r, g, b, a});
const palette = {cream: [255,247,226], brown: [103,62,32], gold: [255,211,80], peach: [244,221,184], mint: [207,226,189]};
class Prefab {
    constructor(name, w = 750, h = 1630, modal = false) {
        this.name = name; this.data = [template('cc.Prefab')];
        this.data[0] = {__type__: 'cc.Prefab', _name: name, _objFlags: 0, __editorExtras__: {}, _native: '', data: ref(1), optimizationPolicy: 0, persistent: false};
        this.root = this.node(null, name, 0, 0, w, h);
        if (w === 750) this.component(this.root, 'cc.Widget', {_alignFlags: 45, _top: 0, _bottom: 0, _left: 0, _right: 0});
        if (modal) this.panel(this.root, 'Dim', 0, 0, w, h, [0,0,0,140]);
    }
    push(item) {this.data.push(item); return this.data.length - 1;}
    node(parent, name, x, y, w, h) {
        const node = template('cc.Node');
        Object.assign(node, {_name: name, _children: [], _components: [], _parent: parent === null ? null : ref(parent),
            _prefab: null, _active: true, _lpos: {__type__: 'cc.Vec3', x, y, z: 0}, _layer: 33554432, _id: ''});
        const id = this.push(node);
        if (parent !== null) this.data[parent]._children.push(ref(id));
        node._prefab = ref(this.push({__type__: 'cc.PrefabInfo', root: ref(1), asset: ref(0), fileId: crypto.randomBytes(12).toString('hex'),
            instance: null, targetOverrides: null, nestedPrefabInstanceRoots: null}));
        this.component(id, 'cc.UITransform', {_contentSize: {__type__: 'cc.Size', width: w, height: h}});
        return id;
    }
    component(node, type, props = {}) {
        const component = template(type) ?? {__type__: type, _name: '', _objFlags: 0, __editorExtras__: {}, _enabled: true, _id: ''};
        Object.assign(component, {node: ref(node), __prefab: null}, props);
        component.__prefab = ref(this.push({__type__: 'cc.CompPrefabInfo', fileId: crypto.randomBytes(12).toString('hex')}));
        const id = this.push(component); this.data[node]._components.push(ref(id)); return id;
    }
    panel(parent, name, x, y, w, h, tint = palette.peach) {
        const node = this.node(parent, name, x, y, w, h);
        this.component(node, 'cc.Sprite', {_spriteFrame: {__uuid__: white + '@f9941', __expectedType__: 'cc.SpriteFrame'},
            _color: color(...tint), _type: 1, _sizeMode: 0});
        return node;
    }
    label(parent, name, text, x, y, w = 600, h = 60, size = 32) {
        const node = this.node(parent, name, x, y, w, h);
        this.component(node, 'cc.Label', {_string: text, _fontSize: size, _actualFontSize: size, _lineHeight: size + 8,
            _color: color(...palette.brown), _isBold: false, _font: null, _isSystemFontUsed: true, _overflow: 2});
        return node;
    }
    button(parent, name, text, x, y, w = 600, h = 100) {
        const node = this.panel(parent, name, x, y, w, h, palette.gold);
        this.component(node, 'cc.Button', {_interactable: true, _transition: 0, clickEvents: []});
        this.label(node, 'Label', text, 0, 0, w - 20, h - 10, 34);
        return node;
    }
    placeholder(parent, name, text, x, y, w, h) {
        const node = this.panel(parent, name, x, y, w, h, palette.mint);
        this.label(node, 'PlaceholderLabel', text, 0, 0, w - 12, Math.min(h, 90), 27);
        return node;
    }
    hud(title) {
        this.panel(this.root, 'Background', 0, 0, 750, 1630, palette.cream);
        const hud = this.node(this.root, 'TopBar', 0, 735, 700, 90);
        this.button(hud, 'BtnBack', '返回', -270, 0, 120, 70);
        this.label(hud, 'EnergyValue', '体力 15', -70, 0, 200, 70);
        this.label(hud, 'FishValue', '小鱼干 28', 180, 0, 260, 70);
        this.label(this.root, 'PageTitle', title, 0, 625, 680, 90, 48);
    }
    save(relative) {
        const file = path.join(base, relative);
        write(file, this.data);
        write(file + '.meta', {ver: '1.1.50', importer: 'prefab', imported: true, uuid: uuid(), files: ['.json'], subMetas: {}, userData: {syncNodeName: this.name}});
    }
}

const home = new Prefab('CatHomeScreen'); home.hud('猫咪小窝');
const room = home.node(home.root, 'Room', 0, 60, 700, 990);
home.placeholder(room, 'RoomBackground', '房间背景', 0, 0, 700, 990);
home.placeholder(room, 'Window', '窗景', -210, 290, 220, 240);
home.placeholder(room, 'Door', '门与旅行入口', 220, 240, 190, 320);
home.node(room, 'FurnitureRoot', 0, 0, 700, 990);
home.placeholder(room, 'CatBed', '猫窝', -200, -30, 220, 200);
home.placeholder(room, 'CatActor', '小猫立绘 / 动画', 0, -230, 380, 360);
home.node(room, 'InteractionEffects', 0, -230, 500, 500);
home.button(home.root, 'BtnCatSelect', '换只小猫', 190, 230, 230, 76);
home.button(home.root, 'BtnPostcards', '图鉴', 230, 100, 150, 76);
home.label(home.root, 'CatStatus', '阿橘正在和毛线球玩耍', 0, -485, 650, 65, 28);
home.button(home.root, 'BtnFeed', '喂食', -170, -580, 300, 80);
home.button(home.root, 'BtnPet', '逗一逗', 170, -580, 300, 80);
home.button(home.root, 'BtnPrepareTravel', '准备旅行', 0, -700, 650, 110);
home.save('prefabs/pages/CatHomeScreen.prefab');

const select = new Prefab('CatSelectModal', 750, 1630, true);
const win = select.panel(select.root, 'Window', 0, -10, 680, 1260, palette.cream);
select.label(win, 'Title', '选择小猫', 0, 525, 500, 75, 42);
select.label(win, 'CollectedCount', '已收集 4/12', 0, 450, 500, 50, 28);
select.button(win, 'BtnClose', '关闭', 240, 545, 135, 65);
const grid = select.node(win, 'CatGrid', 0, 0, 620, 780);
for (let i = 0; i < 6; i++) {
    const card = select.placeholder(grid, 'CatCard' + (i + 1), ['阿橘','团子','花卷','小雪','未解锁','未解锁'][i],
        i % 2 ? 160 : -160, 270 - Math.floor(i / 2) * 260, 285, 235);
    const marks = select.node(card, 'StateMarkers', 0, 0, 285, 235);
    for (const name of ['CurrentBadge','SelectedBadge','NewBadge','LockIcon']) {
        const marker = select.label(marks, name, {CurrentBadge: '当前', SelectedBadge: '选中', NewBadge: '新', LockIcon: '锁定'}[name], 60, 75, 140, 50, 24);
        select.data[marker]._active = name === 'LockIcon' ? i > 3 : name === 'CurrentBadge' && i === 0;
    }
}
select.label(win, 'SelectionHint', '选中的小猫会来到小窝', 0, -475, 600, 55, 28);
select.button(win, 'BtnConfirm', '换到小窝', 0, -565, 560, 95);
select.save('prefabs/modals/CatSelectModal.prefab');

const travel = new Prefab('TravelPrepareScreen'); travel.hud('准备旅行');
travel.placeholder(travel.root, 'TravelBackground', '房间 / 出发场景', 0, 260, 700, 600);
travel.placeholder(travel.root, 'CatActor', '待出发小猫', -100, 240, 300, 280);
travel.placeholder(travel.root, 'Backpack', '背包', 200, 170, 180, 210);
const supplies = travel.panel(travel.root, 'SuppliesPanel', 0, -160, 680, 210);
travel.label(supplies, 'Title', '准备行囊', 0, 60, 620, 60);
travel.label(supplies, 'FoodCount', '口粮 ×5', -140, -10, 270, 60);
travel.button(supplies, 'BtnFoodMinus', '－', -230, -65, 65, 60);
travel.button(supplies, 'BtnFoodPlus', '＋', -50, -65, 65, 60);
travel.button(supplies, 'BtnCharm', '护身铃铛', 160, -30, 240, 100);
const destination = travel.panel(travel.root, 'DestinationPanel', 0, -435, 680, 280);
travel.label(destination, 'Title', '旅行目的地', 0, 85, 620, 60);
travel.placeholder(destination, 'DestinationPreview', '近郊花园', -135, -30, 340, 130);
travel.label(destination, 'Duration', '约30分钟', 200, -25, 230, 65);
travel.node(destination, 'DestinationListRoot', 0, -35, 620, 160);
travel.button(travel.root, 'BtnStartTravel', '出门旅行', 0, -700, 650, 110);
travel.save('prefabs/pages/TravelPrepareScreen.prefab');

const reward = new Prefab('TravelRewardModal', 750, 1630, true);
const rw = reward.panel(reward.root, 'Window', 0, -315, 690, 700, palette.cream);
reward.label(rw, 'Title', '阿橘回来了！', 0, 260, 600, 80, 42);
reward.label(rw, 'Subtitle', '看看这次带回了什么', 0, 185, 600, 60, 28);
const rewards = reward.node(rw, 'RewardsRoot', 0, -5, 650, 230);
['小鱼干 ×20','提示 ×1','明信片 ×1'].forEach((text, i) => {
    const item = reward.placeholder(rewards, 'RewardItem' + (i + 1), text, (i - 1) * 210, 0, 190, 220);
    reward.node(item, 'RewardIcon', 0, 35, 120, 120);
});
reward.button(rw, 'BtnClaim', '收下礼物', 0, -230, 600, 100);
reward.node(reward.root, 'RewardEffects', 0, 0, 750, 1630);
reward.save('prefabs/modals/TravelRewardModal.prefab');

for (const [name, text, w, h] of [['CatCardItem','小猫',285,235], ['DestinationCardItem','旅行目的地',620,160],
    ['RewardItem','奖励',190,220], ['PostcardItem','明信片',285,330]]) {
    const p = new Prefab(name, w, h);
    p.panel(p.root, 'Background', 0, 0, w, h);
    p.node(p.root, 'Icon', 0, 25, w - 30, h - 100);
    p.label(p.root, 'Name', text, 0, -h / 2 + 35, w - 16, 60, 28);
    const marker = p.node(p.root, 'StateMarkers', 0, 0, w, h); p.data[marker]._active = false;
    p.save(`prefabs/items/${name}.prefab`);
}
function jsonAsset(name, data) {
    write(path.join(base, 'configs', name + '.json'), data);
    write(path.join(base, 'configs', name + '.json.meta'), {ver: '1.0.0', importer: 'json', imported: true, uuid: uuid(), files: ['.json'], subMetas: {}, userData: {}});
}
for (const name of ['cats', 'foods', 'destinations', 'postcards', 'rewards', 'furniture']) jsonAsset(name, {schemaVersion: 1, items: []});
jsonAsset('system', {schemaVersion: 1, status: 'scaffold', bundleName: 'CatHomeSources', designSize: {width: 750, height: 1630},
    pages: {home: 'prefabs/pages/CatHomeScreen', travelPrepare: 'prefabs/pages/TravelPrepareScreen'},
    modals: {catSelect: 'prefabs/modals/CatSelectModal', travelReward: 'prefabs/modals/TravelRewardModal'},
    items: {cat: 'prefabs/items/CatCardItem', destination: 'prefabs/items/DestinationCardItem', reward: 'prefabs/items/RewardItem', postcard: 'prefabs/items/PostcardItem'}});

const builderFile = path.join(root, 'settings/v2/packages/builder.json');
const builder = JSON.parse(fs.readFileSync(builderFile, 'utf8'));
if (builder.bundleConfig.custom[profile]) throw Error('Remote profile already exists');
const lobby = JSON.parse(fs.readFileSync(path.join(root, 'assets/LobbySources.meta'), 'utf8'));
const remoteProfile = structuredClone(builder.bundleConfig.custom[lobby.userData.bundleConfigID]);
remoteProfile.displayName = '猫咪小窝远程包';
remoteProfile.configs.miniGame.fallbackOptions.isRemote = true;
remoteProfile.configs.miniGame.overwriteSettings['bytedance-mini-game'].isRemote = true;
builder.bundleConfig.custom[profile] = remoteProfile;
fs.writeFileSync(builderFile, JSON.stringify(builder, null, 2) + '\n');
console.log('Created CatHomeSources remote bundle, 4 editable pages/modals, 4 item prefabs, 7 config placeholders.');
