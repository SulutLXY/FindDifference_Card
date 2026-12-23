import { _decorator, BlockInputEvents, Color, EventTouch, Graphics, Input, Label, Node, UITransform, Vec2, view } from 'cc';
import { UIScreen } from './UIScreen';
import { SidebarGift } from './SidebarGift';

const { ccclass } = _decorator;

/** Bind designed lobby anchors without changing their text, size or position. */
@ccclass('LobbyEntries')
export class LobbyEntries extends UIScreen {
    private _panel: Node | null = null;
    private _subscribeButton: Node | null = null;
    private readonly _bindings: Array<{ node: Node; callback: () => void }> = [];
    private _nativeBound = false;
    private _subscriptionModal: Node | null = null;
    private _subscriptionStatus: Label | null = null;
    private _subscriptionBusy = false;
    private _subscriptionChecking = false;
    private _subscriptionVerified = false;
    private _subscriptionVersion = 0;
    private _caller: Node | null = null;
    private _feedGuideClosed: (() => void) | null = null;
    private _gift: SidebarGift | null = null;
    private readonly _compatibilityActive = new WeakMap<Node, boolean>();

    private _lobbyBound: Node | null = null;
    public bindLobby(): void {
        const lobby = this.flow.lobby?.node;
        if (!lobby) return;
        this._refreshPlatformEntries(lobby);
        if (this._lobbyBound === lobby) return;
        this._lobbyBound = lobby;
        const group = this.findChildDeep(lobby, 'Gameflow');
        const gift = group?.getChildByName('Gameflow');
        const rewardEntry = gift ?? group;
        if (rewardEntry) {
            rewardEntry.active = true;
            if (!rewardEntry.getComponent(SidebarGift)) rewardEntry.addComponent(SidebarGift);
            this._gift = rewardEntry.getComponent(SidebarGift);
        }
        this._bind('Subscription', () => { this._caller = lobby; void this._openSubscription(); }, lobby);
        this._bind('AddDesktop', () => { this._caller = lobby; this._openDesktop(); }, lobby);
        this.bindRewardEntries(this.node);
        this._bind('Shar', () => {
            if (this.flow.platform.isPcCompanion) this.flow.toast('请在手机抖音中分享游戏');
            else this.flow.share();
        }, lobby);
        this._bind('LiveStreamingCompanion', () => { this._caller = lobby; this._open('PC 直播伴侣', [],
            this.flow.platform.isPcCompanion ? '当前正在 PC 直播伴侣中运行，可直接开始挑战'
                : '主播请在电脑的抖音直播伴侣「游戏玩法」中启动本游戏'); }, lobby);
    }

    protected start(): void {
        this.bindLobby();
        const tt = (globalThis as any).tt;
        if (typeof tt?.onTouchEnd === 'function' && typeof tt?.offTouchEnd === 'function') {
            tt.onTouchEnd(this._nativeTouchEnd);
            this._nativeBound = true;
        }
        this.flow.platform.prepareFeedLogin();
    }

    /** 设置和运行时结算弹窗展示时显式接线；可重复调用。 */
    public bindRewardEntries(root: Node): void {
        this._refreshPlatformEntries(root);
        const lobby = this.flow.lobby?.node;
        if (!this._gift && lobby) {
            const group = this.findChildDeep(lobby, 'Gameflow');
            const entry = group?.getChildByName('Gameflow') ?? group;
            if (entry) this._gift = entry.getComponent(SidebarGift) ?? entry.addComponent(SidebarGift);
        }
        const visit = (node: Node) => {
            if (node.name === 'moneyTool') {
                if (this.flow.platform.rewardEntriesEnabled === false) { node.active = false; return; }
                this._bind('Gameflow', () => { this._caller = node; this._gift?.openGift(node); }, node);
                this._bind('Subscription', () => { this._caller = node; void this._openSubscription(); }, node);
                this._bind('AddDesktop', () => { this._caller = node; this._openDesktop(); }, node);
                return;
            }
            for (const child of node.children) visit(child);
        };
        visit(root);
    }

    /** 主页、设置及结算页共用；保留美术预先隐藏的入口，不改布局。 */
    private _refreshPlatformEntries(root: Node): void {
        const platform = this.flow.platform;
        const apply = () => {
            if (this.isValid === false || root.isValid === false) return;
            const visit = (node: Node) => {
                const allowed = node.name === 'moneyTool' ? platform?.rewardEntriesEnabled !== false
                    : node.name === 'AddDesktop' ? platform?.desktopEnabled !== false
                    : node.name === 'CollectGame' ? platform?.favoriteEnabled !== false
                    : ['SevenDay', 'BtnDailySignIn', 'DailySignInEntry'].includes(node.name) ? platform?.dailySignInEnabled !== false
                    : node.name === 'BtnRank' ? platform?.supportsRanking !== false
                    : node.name === 'Subscription' ? platform?.supportsFeedSubscription !== false
                    : node.name === 'Shar' ? platform?.supportsSharing !== false
                        : node.name === 'LiveStreamingCompanion' ? !platform?.isHarmony : null;
                if (allowed !== null) {
                    if (!this._compatibilityActive.has(node)) this._compatibilityActive.set(node, node.active !== false);
                    node.active = this._compatibilityActive.get(node)! && allowed;
                }
                for (const child of node.children) visit(child);
            };
            visit(root);
            if (platform?.supportsFeedSubscription === false) this._closeSubscription();
        };
        apply();
        void platform?.detectHarmony?.().then(apply);
    }

    protected update(): void {
        if (this._caller && (!this._caller.isValid || !this._caller.activeInHierarchy)) {
            this._close(); this._closeSubscription(); this._gift?.closeGift(); this._caller = null;
        }
    }

    private _openDesktop(): void {
        this._perform(this.flow.platform.addDesktop());
    }

    /** Native synchronous callback required by full-scene Feed subscriptions. */
    private readonly _nativeTouchEnd = (event: any): void => {
        if (this.flow?.platform?.supportsFeedSubscription === false) return;
        const button = this._subscribeButton;
        if (!button?.isValid || !button.activeInHierarchy || !this.node.activeInHierarchy) return;
        const tt = (globalThis as any).tt;
        let dpr = 1;
        try { dpr = tt.getSystemInfoSync?.().pixelRatio || 1; } catch { return; }
        const ui = button.getComponent(UITransform);
        if (!ui) return;
        for (const point of event.changedTouches ?? []) {
            const x = point.clientX ?? point.x;
            const y = point.clientY ?? point.y;
            if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
            // Match the engine's native screen coordinates, including the UI camera and masks.
            const location = new Vec2(x * dpr, (view.getFrameSize().height - y) * dpr);
            if (ui.hitTest(location)) {
                this._requestSubscription();
                break;
            }
        }
    };

    public openFeedSubscription(caller: Node, onClose?: () => void): boolean {
        if (this.flow.feed?.isPreview || this.flow.platform.supportsFeedSubscription === false) return false;
        let root = this.node;
        while (root.parent) root = root.parent;
        if (!this.findChildDeep(root, 'ADDSubscription')) return false;
        this._caller = caller;
        this._feedGuideClosed = onClose ?? null;
        void this._openSubscription();
        return true;
    }

    private async _openSubscription(): Promise<void> {
        if (this.flow.platform.supportsFeedSubscription === false) {
            this.flow.toast('当前系统暂不支持订阅功能');
            return;
        }
        this._close();
        let root = this.node;
        while (root.parent) root = root.parent;
        if (!this._subscriptionModal) {
            this._subscriptionModal = this.findChildDeep(root, 'ADDSubscription');
            if (!this._subscriptionModal) { this.flow.toast('订阅面板尚未配置'); return; }
            const modal = this._subscriptionModal;
            if (!modal.getComponent(BlockInputEvents)) modal.addComponent(BlockInputEvents);
            this._subscribeButton = this.findChildDeep(modal, 'BtnReview');
            this._subscriptionStatus = this.findChildDeep(modal, 'Tips')?.getComponent(Label) ?? null;
            const bind = (node: Node, callback: () => void) => {
                const handler = this.buttonTouchHandler(node, callback);
                node.on(Input.EventType.TOUCH_END, handler, this);
                this._bindings.push({ node, callback: handler });
            };
            const visit = (node: Node) => {
                if (node.name === 'BtnClose') bind(node, () => this._closeSubscription());
                for (const child of node.children) visit(child);
            };
            visit(modal);
            if (this._subscribeButton) bind(this._subscribeButton, () => {
                if (!this._nativeBound) this._requestSubscription();
            });
        }
        this._subscriptionModal.active = true;
        this._subscriptionModal.setSiblingIndex(this._subscriptionModal.parent!.children.length - 1);
        const version = ++this._subscriptionVersion;
        this._subscriptionChecking = true;
        this._subscriptionVerified = false;
        this._refreshSubscription('正在查询订阅状态…');
        const message = await this.flow.platform.checkFeedStatus();
        if (!this.isValid || version !== this._subscriptionVersion || !this._subscriptionModal?.active) return;
        this._subscriptionChecking = false;
        this._subscriptionVerified = !message;
        const notice = message ?? this._claimSubscriptionReward();
        this._refreshSubscription(notice ?? undefined);
        if (notice) this.flow.toast(notice);
    }

    private _refreshSubscription(message?: string): void {
        const subscribed = this.flow.platform.feedSubscribed === true;
        const claimed = this.flow.save.data.feedSubscriptionRewardClaimed === true;
        if (this._subscriptionStatus) {
            this._subscriptionStatus.node.active = subscribed || this._subscriptionChecking || !!message;
            this._subscriptionStatus.string = subscribed
                ? claimed ? '已完成订阅，奖励已领取' : message || '已完成订阅，奖励待领取'
                : message || (this._subscriptionChecking ? '正在查询订阅状态…' : '');
        }
        if (this._subscribeButton) this._subscribeButton.active = !subscribed || !claimed;
        const label = this._subscribeButton?.getComponentInChildren(Label);
        if (label) label.string = this._subscriptionBusy ? '订阅中…'
            : subscribed ? this._subscriptionVerified ? '领取奖励' : '重试查询' : '去订阅';
    }

    private _claimSubscriptionReward(): string | null {
        if (!this._subscriptionVerified || this.flow.platform.feedSubscribed !== true) return null;
        const result = this.flow.save.claimFeedSubscriptionReward();
        if (result === 'claimed') {
            this.flow.game?.refreshHud();
            return '订阅奖励：免费提示 ×2';
        }
        if (result === 'inventory-full') return '提示库存不足2个空位，请使用后再领取';
        if (result === 'storage-error') return '奖励保存失败，请点击领取奖励重试';
        return null;
    }

    private _requestSubscription(): void {
        if (this.flow.feed?.isPreview) return;
        if (this.flow.platform.supportsFeedSubscription === false) return;
        if (this._subscriptionBusy) return;
        if (this.flow.platform.feedSubscribed === true) {
            if (!this._subscriptionVerified) { void this._openSubscription(); return; }
            const message = this._claimSubscriptionReward() ?? '已完成订阅，奖励已领取';
            this._refreshSubscription(message);
            this.flow.toast(message);
            return;
        }
        // A slow status query must neither swallow the click nor overwrite its result.
        ++this._subscriptionVersion;
        this._subscriptionChecking = false;
        this._subscriptionBusy = true;
        // Invoke before any await, while still inside the native user gesture.
        const result = this.flow.platform.subscribeFeed();
        this._refreshSubscription();
        void result.then(message => {
            if (this.flow.platform.feedSubscribed === true) this._subscriptionVerified = true;
            // 关闭弹窗或切换页面不应丢失已确认的奖励。
            const notice = this._claimSubscriptionReward() ?? message;
            if (!this.isValid) return;
            this._subscriptionBusy = false;
            this._refreshSubscription(notice);
            this.flow.toast(notice);
        });
    }

    private _closeSubscription(): void {
        ++this._subscriptionVersion;
        if (this._subscriptionModal?.isValid) this._subscriptionModal.active = false;
        const closed = this._feedGuideClosed;
        this._feedGuideClosed = null;
        closed?.();
    }

    private _bind(name: string, callback: () => void, root: Node = this.node): void {
        const node = this.findChildDeep(root, name);
        if (!node) return;
        const existing = this._bindings.find(binding => binding.node === node);
        if (existing) {
            // 展示时重新确认监听仍在，避免节点重新启用或外部清理监听后失效。
            node.off(Input.EventType.TOUCH_END, existing.callback, this);
            node.on(Input.EventType.TOUCH_END, existing.callback, this);
            return;
        }
        const handler = this.buttonTouchHandler(node, callback);
        node.on(Input.EventType.TOUCH_END, handler, this);
        this._bindings.push({ node, callback: handler });
    }

    private _perform(result: Promise<string>): void {
        void result.then(message => { if (this.isValid) this.flow.toast(message); });
    }

    private _open(title: string, actions: Array<[string, () => void]>, note = ''): void {
        this._closeSubscription();
        this._close();
        const panel = this._make(this.node, 'LobbyEntryModal', 2000, 3000);
        panel.addComponent(BlockInputEvents);
        this._fill(panel, 2000, 3000, new Color(0, 0, 0, 160));
        const card = this._make(panel, 'Card', 600, 460);
        this._fill(card, 600, 460, new Color(255, 249, 228));
        this._text(card, 'Title', title, 165, 32);
        if (note) this._text(card, 'Note', note, 60, 25);
        actions.forEach(([text, callback], index) => {
            const button = this._make(card, `Action${index}`, 430, 74);
            button.setPosition(0, actions.length === 1 ? -45 : 40 - index * 100);
            this._fill(button, 430, 74, new Color(51, 155, 245));
            this._text(button, 'Label', text, 0, 28);
            button.on(Input.EventType.TOUCH_END, (event: EventTouch) => { event.propagationStopped = true; callback(); }, this);
        });
        const close = this._make(card, 'Close', 430, 64);
        close.setPosition(0, -165);
        this._text(close, 'Label', '关闭', 0, 26);
        close.on(Input.EventType.TOUCH_END, () => this._close(), this);
        this._panel = panel;
    }

    private _make(parent: Node, name: string, width: number, height: number): Node {
        const node = new Node(name); node.layer = parent.layer; node.parent = parent;
        node.addComponent(UITransform).setContentSize(width, height);
        return node;
    }
    private _fill(node: Node, width: number, height: number, color: Color): void {
        const graphics = node.addComponent(Graphics); graphics.fillColor = color;
        graphics.roundRect(-width / 2, -height / 2, width, height, 16); graphics.fill();
    }
    private _text(parent: Node, name: string, value: string, y: number, size: number): void {
        const node = this._make(parent, name, 540, 100); node.setPosition(0, y);
        const label = node.addComponent(Label); label.string = value; label.fontSize = size; label.lineHeight = size + 8;
        label.color = new Color(113, 68, 29); label.horizontalAlign = Label.HorizontalAlign.CENTER;
        label.verticalAlign = Label.VerticalAlign.CENTER; label.overflow = Label.Overflow.SHRINK;
    }
    private _close(): void {
        if (this._panel?.isValid) { this._panel.active = false; this._panel.destroy(); }
        this._panel = null;
    }
    protected onDisable(): void { this._close(); this._closeSubscription(); }
    protected onDestroy(): void {
        this._close();
        this._closeSubscription();
        for (const { node, callback } of this._bindings) if (node.isValid) node.off(Input.EventType.TOUCH_END, callback, this);
        if (this._nativeBound) (globalThis as any).tt?.offTouchEnd?.(this._nativeTouchEnd);
    }
}
