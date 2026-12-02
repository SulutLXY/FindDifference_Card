import { _decorator, BlockInputEvents, Button, Color, EventTouch, instantiate, Label, Node, Prefab, Sprite, SpriteFrame, tween, Tween, Vec3 } from 'cc';
import { PREVIEW } from 'cc/env';
import { UIScreen } from '../ui/UIScreen';

const { ccclass, property } = _decorator;

/** 宠物页交互原型：页面往返、换猫、互动反馈；经济与旅行产出暂不接入。 */
@ccclass('CatHomeScreen')
export class CatHomeScreen extends UIScreen {
    @property({ type: Node, tooltip: '返回主页；未绑定时在页面中查找 BtnBack' })
    public btnBack: Node | null = null;
    @property(Node) public btnTravel: Node | null = null;
    @property(Node) public btnPrepareTravel: Node | null = null;
    @property(Node) public btnCatSelect: Node | null = null;
    @property(Node) public btnAlbum: Node | null = null;
    @property(Node) public btnFeed: Node | null = null;
    @property(Node) public btnPet: Node | null = null;
    @property(Node) public catActor: Node | null = null;
    @property(Node) public btnCompleteTravel: Node | null = null;
    @property({ tooltip: '旅行最短时长（小时）', min: 0.01 }) public travelMinHours = 4;
    @property({ tooltip: '旅行最长时长（小时）', min: 0.01 }) public travelMaxHours = 8;
    @property([SpriteFrame]) public catPortraits: SpriteFrame[] = [];
    @property([String]) public catNames: string[] = ['阿橘', '团子', '花卷', '小雪'];

    private _views = new Map<string, Node>();
    private _prefabs: Prefab[] = [];
    private _pending = new Map<string, Promise<Node>>();
    private _homeNodes: Node[] = [];
    private _version = 0;
    private _disposed = false;
    private _selected = '';
    private _actorScale: Vec3 | null = null;
    private _travelTick = 0;
    private _rewardOpening = false;
    private _rewardRetryAt = 0;
    private _travelGrayscale = new Map<Sprite, boolean>();

    protected onLoad(): void {
        this._homeNodes = this.node.children.slice();
        for (const child of this._homeNodes) this._homeVisibility.set(child, child.active);
        this.catActor ??= this.findChildDeep(this.node, 'CatActor');
        this._actorScale = this.catActor?.scale.clone() ?? null;
        this._wire(this.btnBack, 'BtnBack', () => this.flow.returnToLobby());
        this._wire(this.btnTravel, 'Placeholder', () => { void this._open('travel'); });
        this._wire(this.btnPrepareTravel, 'BtnPrepareTravel', () => { void this._open('travel'); });
        this._wire(this.btnCatSelect, 'BtnCatSelect', () => { void this._open('cats'); });
        this._wire(this.btnAlbum, 'BtnPostcards', () => { void this._open('cats'); });
        this._wire(this.btnFeed, 'BtnFeed', () => this._interact('feed'));
        this._wire(this.btnPet, 'BtnPet', () => this._interact('pet'));
        this.btnCompleteTravel ??= this.findChildDeep(this.node, 'BtnCompleteTravel');
        this._wire(this.btnCompleteTravel, 'BtnCompleteTravel', () => {
            if (!PREVIEW) return;
            if (!this.flow.save.finishHomeTravelForPreview()) { this.flow.toast('旅行状态保存失败，请重试'); return; }
            this._refreshTravel();
        });
        for (const sprite of (this.btnPrepareTravel ?? this.findChildDeep(this.node, 'BtnPrepareTravel'))?.getComponentsInChildren(Sprite) ?? [])
            this._travelGrayscale.set(sprite, sprite.grayscale);
    }

    /** 图鉴按钮包含换猫按钮，阻止冒泡，避免一次点击触发两个入口。 */
    private _wire(bound: Node | null, name: string, callback: () => void, root = this.node): void {
        const node = bound?.isValid ? bound : this.findChildDeep(root, name);
        if (!node) return;
        const hit = this.buttonTouchHandler(node, callback);
        node.on(Node.EventType.TOUCH_END, (event?: EventTouch) => { if (event) event.propagationStopped = true; hit(event); }, this);
    }

    protected onOpen(): void {
        this._backHome();
        this._refreshCat();
        this._refreshTravel();
    }

    protected update(dt: number): void {
        this._travelTick += dt;
        if (this._travelTick < 0.25) return;
        this._travelTick = 0; this._refreshTravel();
    }

    private _refreshTravel(): void {
        const trip = this.flow.save.data.catHomeTravel;
        const seconds = trip ? Math.max(0, Math.ceil((trip.endAt - Date.now()) / 1000)) : 0;
        const button = this.btnPrepareTravel ?? this.findChildDeep(this.node, 'BtnPrepareTravel');
        const component = button?.getComponent(Button);
        if (component) component.interactable = !trip;
        for (const [sprite, initial] of this._travelGrayscale) if (sprite.isValid) sprite.grayscale = trip ? true : initial;
        const countdown = this.findChildDeep(this.node, 'TravelCountdown');
        if (countdown) {
            countdown.active = !!trip;
            const label = countdown.getComponent(Label);
            if (label) label.string = seconds > 0 ? `旅行中 ${this._formatTime(seconds)}` : '旅行已完成';
        }
        if (this.btnCompleteTravel) this.btnCompleteTravel.active = PREVIEW && !!trip && seconds > 0;
        if (trip) this._status(seconds > 0 ? `${this._catName(trip.catId)}旅行中` : `${this._catName(trip.catId)}旅行回来了！`);
        if (trip && seconds === 0 && !this._rewardOpening && !this._views.get('reward')?.active
            && Date.now() >= this._rewardRetryAt && this.node.activeInHierarchy) {
            this._rewardOpening = true;
            void this._open('reward').finally(() => { this._rewardOpening = false; this._rewardRetryAt = Date.now() + 5000; });
        }
    }

    private _formatTime(seconds: number): string {
        return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
            .map(value => String(value).padStart(2, '0')).join(':');
    }

    private _startTravel(): void {
        const minimum = Math.max(0.01, Number.isFinite(this.travelMinHours) ? this.travelMinHours : 4);
        const maximum = Math.max(minimum, Number.isFinite(this.travelMaxHours) ? this.travelMaxHours : 8);
        const seconds = Math.round((minimum + Math.random() * (maximum - minimum)) * 3600);
        if (!this.flow.save.startHomeTravel(seconds)) { this.flow.toast('旅行未能保存，请重试'); return; }
        this._backHome(); this._refreshTravel();
    }

    private _closeTravelResult(): void {
        if (!this.flow.save.acknowledgeHomeTravel()) { this.flow.toast('旅行状态保存失败，请重试'); return; }
        this._backHome(); this._refreshCat(); this._refreshTravel();
    }

    private _catName(id = this.flow.save.data.catHomeSelection ?? 'CatCard1'): string {
        const index = Number(id.replace('CatCard', '')) - 1;
        return this.catNames[index] || `小猫${index + 1}`;
    }

    private _refreshCat(): void {
        const id = this.flow.save.data.catHomeSelection ?? 'CatCard1';
        const sprite = this.catActor?.getComponent(Sprite);
        const portrait = this.catPortraits[Number(id.replace('CatCard', '')) - 1];
        if (sprite && portrait) {
            sprite.spriteFrame = portrait;
            sprite.color = new Color(255, 255, 255, sprite.color.a);
        }
        this._status(`${this._catName(id)}正在小窝里等你`);
    }

    private _status(text: string): void {
        const label = this.findChildDeep(this.node, 'CatStatus')?.getComponent(Label);
        if (label) label.string = text;
    }

    private _interact(kind: 'feed' | 'pet'): void {
        if (this.flow.save.data.catHomeTravel) { this._refreshTravel(); return; }
        this._status(kind === 'feed' ? `${this._catName()}开心地吃起了小鱼干` : `${this._catName()}蹭了蹭你，发出呼噜声`);
        const actor = this.catActor, original = this._actorScale;
        if (!actor?.isValid || !original) return;
        Tween.stopAllByTarget(actor);
        actor.setScale(original);
        tween(actor).to(0.12, { scale: new Vec3(original.x * 1.06, original.y * 0.95, original.z) })
            .to(0.15, { scale: original.clone() }).start();
    }

    private _backHome(): void {
        ++this._version;
        for (const child of this._homeNodes) if (child.isValid) child.active = this._homeVisibility.get(child) ?? child.active;
        for (const view of this._views.values()) if (view.isValid) view.active = false;
    }

    private async _open(kind: 'cats' | 'travel' | 'reward'): Promise<void> {
        if (kind === 'travel' && this.flow.save.data.catHomeTravel) { this._refreshTravel(); return; }
        const version = ++this._version;
        try {
            const view = await this._ensureView(kind);
            if (this._disposed || !this.node.activeInHierarchy || version !== this._version) return;
            for (const other of this._views.values()) other.active = other === view;
            for (const child of this._homeNodes) child.active = this._homeVisibility.get(child) !== false;
            view.active = true;
            view.setSiblingIndex(this.node.children.length - 1);
            if (kind === 'cats') this._refreshCards(view);
            if (kind === 'reward') {
                const title = this.findChildDeep(view, 'Title')?.getComponent(Label);
                if (title) title.string = `${this._catName(this.flow.save.data.catHomeTravel?.catId)}旅行回来了！`;
            }
            this._refreshTravel();
        } catch (error) {
            if (this._disposed || version !== this._version || !this.node.activeInHierarchy) return;
            console.warn('[CatHome] 子页面加载失败', error);
            this.flow.toast('页面加载失败，请重试');
        }
    }

    private _homeVisibility = new Map<Node, boolean>();

    private _ensureView(kind: string): Promise<Node> {
        const existing = this._views.get(kind);
        if (existing?.isValid) return Promise.resolve(existing);
        const pending = this._pending.get(kind);
        if (pending) return pending;
        const path = kind === 'cats' ? 'prefabs/modals/CatSelectModal' : kind === 'reward'
            ? 'prefabs/modals/TravelRewardModal' : 'prefabs/pages/TravelPrepareScreen';
        const request = this.flow.loadCatHomePrefab(path).then(prefab => {
            if (this._disposed || !this.node.isValid) { prefab.decRef(); throw new Error('宠物页已销毁'); }
            let view: Node | null = null;
            try {
                view = instantiate(prefab); view.active = false; view.parent = this.node;
                view.addComponent(BlockInputEvents);
                if (kind === 'cats') {
                    this._wire(null, 'BtnClose', () => this._backHome(), view);
                    this._wire(null, 'BtnConfirm', () => this._confirmCat(view!), view);
                    const grid = this.findChildDeep(view, 'CatGrid');
                    for (const card of grid?.children ?? []) this._wire(card, '', () => this._chooseCard(view!, card), view);
                } else if (kind === 'travel') {
                    // 当前旅行页没有返回按钮，复用主页已有返回图标，置于左上角。
                    const back = instantiate(this.btnBack ?? this.findChildDeep(this.node, 'BtnBack')!);
                    back.name = 'BtnBack'; back.parent = view; back.setPosition(-300, 730, 0);
                    this._wire(back, '', () => this._backHome(), view);
                    for (const name of ['next_btn', 'back_btn']) this._wire(null, name,
                        () => this.flow.toast('暂无其他旅行目的地'), view);
                    this._wire(null, 'BtnStartTravel', () => this._startTravel(), view);
                } else {
                    this._wire(null, 'BtnClaim', () => this._closeTravelResult(), view);
                    this._wire(null, 'button_close', () => this._closeTravelResult(), view);
                    const rewards = this.findChildDeep(view, 'RewardsRoot');
                    if (rewards) rewards.active = false;
                    const subtitle = this.findChildDeep(view, 'Subtitle')?.getComponent(Label);
                    if (subtitle) subtitle.string = '旅途已完成，欢迎回家';
                    const claim = this.findChildDeep(view, 'BtnClaim')?.getComponentInChildren(Label);
                    if (claim) claim.string = '完成';
                }
                this._prefabs.push(prefab); this._views.set(kind, view); return view;
            } catch (error) { view?.destroy(); prefab.decRef(); throw error; }
        }).finally(() => this._pending.delete(kind));
        this._pending.set(kind, request); return request;
    }

    private _chooseCard(view: Node, card: Node): void {
        if (this.findChildDeep(card, 'LockIcon')?.active) { this.flow.toast('这只小猫暂未解锁'); return; }
        this._selected = card.name;
        this._refreshCards(view, false);
    }

    private _refreshCards(view: Node, reset = true): void {
        const current = this.flow.save.data.catHomeSelection ?? 'CatCard1';
        if (reset) this._selected = current;
        const cards = this.findChildDeep(view, 'CatGrid')?.children ?? [];
        for (const [index, card] of cards.entries()) {
            const label = this.findChildDeep(card, 'PlaceholderLabel')?.getComponent(Label);
            if (label && this.catNames[index]) label.string = this.catNames[index];
            for (const [name, active] of [['CurrentBadge', card.name === current], ['SelectedBadge', card.name === this._selected]] as const) {
                const badge = this.findChildDeep(card, name); if (badge) badge.active = active;
            }
        }
        const hint = this.findChildDeep(view, 'SelectionHint')?.getComponent(Label);
        if (hint) hint.string = `已选择：${this._catName(this._selected)}`;
    }

    private _confirmCat(view: Node): void {
        const card = this.findChildDeep(view, this._selected);
        if (!card || this.findChildDeep(card, 'LockIcon')?.active) return;
        if (!this.flow.save.selectHomeCat(this._selected)) { this.flow.toast('保存失败，请重试'); return; }
        this._backHome(); this._refreshCat();
    }

    protected onClose(): void { this._backHome(); this._resetActor(); }
    protected onDisable(): void { ++this._version; this._resetActor(); super.onDisable(); }
    private _resetActor(): void {
        if (this.catActor?.isValid && this._actorScale) { Tween.stopAllByTarget(this.catActor); this.catActor.setScale(this._actorScale); }
    }
    protected onDestroy(): void {
        this._disposed = true; ++this._version; this._resetActor();
        for (const view of this._views.values()) if (view.isValid) view.destroy();
        this._views.clear();
        for (const prefab of this._prefabs) prefab.decRef();
        this._prefabs = []; super.onDestroy();
    }
}
