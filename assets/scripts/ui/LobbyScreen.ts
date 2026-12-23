import { _decorator, Animation, AnimationClip, AssetManager, assetManager, Label, Node, Sprite, SpriteFrame } from 'cc';
import { UIScreen } from './UIScreen';
import { LobbyEntries } from './LobbyEntries';
import { FavoriteGift } from './FavoriteGift';
import { APP_VERSION } from '../core/AppVersion';
import { EnergyDisplay } from './EnergyDisplay';

const { ccclass, property } = _decorator;

const HERO_BUNDLE = 'MainGameAimation';
const HERO_CLIP = 'N_Cat_01/An_MainGame_N_Cat_01';
const HERO_FRAME = 'N_Cat_01/N_Cat_01_ (1)/spriteFrame';

/**
 * 大厅界面（Screens/Lobby）。
 *
 * 命名规则（未拖拽绑定时按此自动查找）：
 * - BtnStart   开始挑战按钮（Node，其下 currentLevel 单行显示关卡名）
 * - BtnLevels  选择关卡按钮（Node）
 * - BtnRank    排行榜按钮（Node，占位）
 * - BtnCollect 收藏按钮（Node）
 * - Title      游戏标题（Label，可选）
 * - Subtitle   副标题（Label，可选）
 * - FooterEnv  底部环境信息（Label，运行时刷新）
 */
@ccclass('LobbyScreen')
export class LobbyScreen extends UIScreen {
    @property({ type: Node, displayName: 'Setting', tooltip: '主页设置按钮，由场景设计并绑定' })
    public setting: Node | null = null;

    @property({ type: Node, tooltip: '开始挑战按钮（命名 BtnStart）' })
    public btnStart: Node | null = null;

    @property({ type: Node, tooltip: '选择关卡按钮（命名 BtnLevels）' })
    public btnLevels: Node | null = null;

    @property({ type: Node, tooltip: '排行榜按钮（命名 BtnRank，占位）' })
    public btnRank: Node | null = null;

    @property({ type: Node, tooltip: '收藏按钮（命名 BtnCollect）' })
    public btnCollect: Node | null = null;

    @property({ type: Node, tooltip: '宠物小窝入口（命名 BtnCat）' })
    public btnCat: Node | null = null;

    @property({ type: Node, tooltip: '复用主页设计的七日签到入口；未绑定时查找 SevenDay，不生成额外按钮' })
    public btnDailySignIn: Node | null = null;

    @property({ type: Label, tooltip: '当前关卡提示（BtnStart 下的 currentLevel，单行显示关卡名）' })
    public currentLevel: Label | null = null;

    @property({ type: Label, tooltip: '底部环境信息（命名 FooterEnv）' })
    public footerEnv: Label | null = null;

    private _heroAnimation: Animation | null = null;
    private _heroSprite: Sprite | null = null;
    private _heroAssets: { clip: AnimationClip; frame: SpriteFrame } | null = null;
    private _heroPending: Promise<void> | null = null;
    private _heroRequest = 0;
    private _heroAssetVersion = 0;
    private _heroPlaceholder: SpriteFrame | null = null;
    private _heroPlaceholders: Array<{ sprite: Sprite; frame: SpriteFrame | null; enabled: boolean }> = [];
    private _heroReleaseTimer: ReturnType<typeof setTimeout> | null = null;
    private readonly _rankEntryActive = new WeakMap<Node, boolean>();

    protected onLoad(): void {
        this._applyRankVisibility();
        void EnergyDisplay.attach(this.node);
        const hero = this.node.getChildByName('bg_showIcon');
        this._heroAnimation = hero?.getComponent(Animation) ?? null;
        this._heroSprite = hero?.getComponent(Sprite) ?? null;
        this._heroPlaceholder = this._heroSprite?.spriteFrame ?? null;
        // 动画也会改写子节点Sprite；全部保存静态帧，不能只处理主图。
        this._heroPlaceholders = (hero?.getComponentsInChildren(Sprite) ?? []).map(sprite => {
            const frame = sprite.spriteFrame;
            frame?.addRef();
            return { sprite, frame, enabled: sprite.enabled };
        });
        if (this._heroAnimation) this._heroAnimation.playOnLoad = false;
        // 编辑器绑定的静态首帧在动画下载期间保持可见。
        if (this._heroSprite) this._heroSprite.enabled = !!this._heroSprite.spriteFrame;
        const entryHost = this.flow.node.parent ?? this.node;
        if (!entryHost.getComponent(LobbyEntries)) entryHost.addComponent(LobbyEntries);
        if (!entryHost.getComponent(FavoriteGift)) entryHost.addComponent(FavoriteGift);
        this.wireButton(this.setting, 'Setting', () => this.flow.showSettings(false));
        this.wireButton(this.btnStart, 'BtnStart', () => this.flow.startContinue());
        this.wireButton(this.btnLevels, 'BtnLevels', () => { void this.flow.enterLevelSelection(); });
        this.wireButton(this.btnRank, 'BtnRank', () => this.flow.showRank());
        // 场景按钮名为 Btncollect（小写 c），命名查找与实际节点保持一致
        this.wireButton(this.btnCollect, 'Btncollect', () => this.flow.showCollect());
        this.wireButton(this.btnCat, 'BtnCat', () => { void this.flow.showCatHome(); });
        void this._attachDailyEntry();
    }

    public tutorialEntry(kind: 'chapters' | 'collection'): Node | null {
        return kind === 'chapters' ? this.resolveNode(this.btnLevels, 'BtnLevels')
            : this.resolveNode(this.btnCollect, 'Btncollect');
    }

    protected onOpen(): void {
        this._cancelHeroRelease();
        const host = this.flow.node.parent;
        host?.getComponent(LobbyEntries)?.bindLobby();
        host?.getComponent(FavoriteGift)?.bindLobby();
        void this._attachDailyEntry();
        this._refreshLevelSelectEntry();
        this._refreshDailyEntry();
        this._applyRankVisibility();
        void this._refreshRankVisibility();
        this.setLabel(this.footerEnv, 'FooterEnv', `当前环境：${this.flow.platform.kind.toUpperCase()}  |  版本号：${APP_VERSION}`);
        // 只显示开始挑战实际进入的关卡名。
        void this._refreshContinueLabel();
        void this._showHero();
    }

    private _entryElapsed = 0;

    protected update(dt: number): void {
        this._entryElapsed += dt;
        if (this._entryElapsed < 1) return;
        this._entryElapsed = 0;
        this._refreshDailyEntry();
    }

    private _refreshDailyEntry(): void {
        const entry = this._findDailyEntry();
        if (this.flow.platform.dailySignInEnabled === false) {
            if (entry) entry.active = false;
            return;
        }
        const dot = entry?.getChildByName('Available');
        if (dot) dot.active = this.flow.dailySignInAvailable;
        this.flow.promptDailySignIn();
    }

    private _findDailyEntry(): Node | null {
        if (this.btnDailySignIn?.isValid) return this.btnDailySignIn;
        return this.findChildDeep(this.node, 'SevenDay')
            ?? this.findChildDeep(this.node, 'BtnDailySignIn')
            ?? this.findChildDeep(this.node, 'DailySignInEntry');
    }

    private _attachDailyEntry(): void {
        const entry = this._findDailyEntry();
        if (!entry) return;
        if (this.flow.platform.dailySignInEnabled === false) { entry.active = false; return; }
        entry.off(Node.EventType.TOUCH_END, undefined, this);
        entry.on(Node.EventType.TOUCH_END, this.buttonTouchHandler(entry, () => { void this.flow.openDailySignIn(); }), this);
        this._refreshDailyEntry();
    }

    private _refreshLevelSelectEntry(): void {
        const button = this.resolveNode(this.btnLevels, 'BtnLevels');
        if (!button) return;
        const videoIcon = button.getChildByName('icon_videoplay');
        if (videoIcon) videoIcon.active = false;
        const unlockTip = this.findChildDeep(button, 'LabelTips');
        if (unlockTip) unlockTip.active = false;
    }

    protected onDisable(): void {
        ++this._heroRequest;
        if (this._heroAnimation?.isValid) this._heroAnimation.stop();
        this._scheduleHeroRelease();
    }

    private _scheduleHeroRelease(): void {
        this._cancelHeroRelease();
        this._heroReleaseTimer = setTimeout(() => {
            this._heroReleaseTimer = null;
            if (!this.enabledInHierarchy) this._releaseHeroAssets();
        }, 10000);
    }

    protected onDestroy(): void {
        this._cancelHeroRelease();
        this._releaseHeroAssets();
        for (const entry of this._heroPlaceholders) {
            if (entry.sprite.isValid) entry.sprite.spriteFrame = null;
            entry.frame?.decRef();
        }
        this._heroPlaceholders = [];
        this._heroPlaceholder = null;
    }

    private _cancelHeroRelease(): void {
        if (this._heroReleaseTimer !== null) clearTimeout(this._heroReleaseTimer);
        this._heroReleaseTimer = null;
    }

    private _releaseHeroAssets(): void {
        ++this._heroRequest;
        ++this._heroAssetVersion;
        this._heroPending = null;
        if (this._heroAnimation?.isValid) {
            this._heroAnimation.stop();
            this._heroAnimation.defaultClip = null;
            this._heroAnimation.clips = [];
        }
        // 先断开所有动画帧引用，再decRef动画（其依赖会被引擎销毁并清空UV）。
        for (const entry of this._heroPlaceholders) {
            if (!entry.sprite.isValid) continue;
            const frame = entry.frame?.isValid ? entry.frame : null;
            entry.sprite.spriteFrame = frame;
            entry.sprite.enabled = entry.enabled && !!frame;
        }
        this._heroAssets?.clip.decRef();
        this._heroAssets?.frame.decRef();
        this._heroAssets = null;
    }

    /** 选关页提前加载，只准备资源，不激活主页或播放动画。 */
    public async preloadHero(): Promise<void> {
        try {
            await this._loadHeroAssets();
        } catch (error) {
            if (this.isValid) console.warn('[LobbyScreen] 首页动画预加载失败，打开时重试', error);
        }
    }

    /** 下载期间保留首帧；离开页面后的异步回调不能重新开始播放。 */
    private async _showHero(): Promise<void> {
        const animation = this._heroAnimation;
        const sprite = this._heroSprite;
        if (!animation || !sprite) return;
        const request = ++this._heroRequest;
        try {
            await this._loadHeroAssets();
            if (!this.isValid || request !== this._heroRequest || !this.enabledInHierarchy
                || !animation.isValid || !sprite.isValid || !this._heroAssets) return;
            const { clip, frame } = this._heroAssets;
            if (animation.defaultClip !== clip) {
                animation.clips = [clip];
                animation.defaultClip = clip;
            }
            sprite.spriteFrame = frame;
            sprite.enabled = true;
            animation.play(clip.name);
        } catch (error) {
            // 首页装饰加载失败不影响按钮使用；下一次打开首页重新尝试。
            if (this.isValid && request === this._heroRequest) {
                console.warn('[LobbyScreen] 首页动画加载失败', error);
            }
        }
    }

    /** 合并并发请求；离开10秒释放，旧请求迟到不得重新占用内存。 */
    private _loadHeroAssets(): Promise<void> {
        if (this._heroAssets) return Promise.resolve();
        if (this._heroPending) return this._heroPending;
        const version = this._heroAssetVersion;
        const pending = (async () => {
            const bundle = assetManager.getBundle(HERO_BUNDLE) ?? await new Promise<AssetManager.Bundle>((resolve, reject) => {
                assetManager.loadBundle(HERO_BUNDLE, (error, loaded) => {
                    if (error || !loaded) reject(error ?? new Error('首页动画资源包加载失败'));
                    else resolve(loaded);
                });
            });
            if (!this.isValid || version !== this._heroAssetVersion) return;
            const held: Array<AnimationClip | SpriteFrame> = [];
            const results = await Promise.all([
                new Promise<AnimationClip>((resolve, reject) => {
                    bundle.load(HERO_CLIP, AnimationClip, (error, loaded) => {
                        if (error || !loaded) reject(error ?? new Error('首页动画加载失败'));
                        else { loaded.addRef(); held.push(loaded); resolve(loaded); }
                    });
                }),
                new Promise<SpriteFrame>((resolve, reject) => {
                    bundle.load(HERO_FRAME, SpriteFrame, (error, loaded) => {
                        if (error || !loaded) reject(error ?? new Error('首页动画首帧加载失败'));
                        else { loaded.addRef(); held.push(loaded); resolve(loaded); }
                    });
                }),
            ].map(task => task.then(value => ({ value, error: null as unknown }), error => ({ value: null, error }))));
            const failed = results.find(result => result.error);
            if (failed || !this.isValid || version !== this._heroAssetVersion) {
                for (const asset of held) asset.decRef();
                if (failed) throw failed.error;
                return;
            }
            this._heroAssets = { clip: results[0].value as AnimationClip, frame: results[1].value as SpriteFrame };
            if (!this.enabledInHierarchy && this._heroReleaseTimer === null) this._scheduleHeroRelease();
        })().finally(() => { if (this._heroPending === pending) this._heroPending = null; });
        this._heroPending = pending;
        return pending;
    }

    private async _refreshContinueLabel(): Promise<void> {
        const label = this.resolveLabel(this.currentLevel, 'BtnStart/currentLevel');
        if (!label) return;
        label.enableWrapText = false;
        label.overflow = Label.Overflow.SHRINK;
        try {
            const target = await this.flow.findContinueTarget();
            if (!this.isValid || !label.isValid) return;
            let name = target?.level.name ?? (this.flow.cities.length ? '全部通关，恭喜！' : '点击开始重试');
            if (target) {
                const prefix = `${target.city.name}-`;
                if (name.startsWith(prefix)) name = name.slice(prefix.length);
            }
            label.string = name.replace(/[\r\n]+/g, ' ').trim();
        } catch (error) {
            if (this.isValid && label.isValid) label.string = '点击开始重试';
            console.warn('[LobbyScreen] 当前关卡信息加载失败', error);
        }
    }

    /** 平台只限制可见性，不能把预制体里关闭的入口重新打开。 */
    private _applyRankVisibility(): void {
        const button = this.resolveNode(this.btnRank, 'BtnRank');
        if (!button) return;
        if (!this._rankEntryActive.has(button)) this._rankEntryActive.set(button, button.active);
        button.active = this._rankEntryActive.get(button)! && this.flow.platform.supportsRanking !== false
            && !this.flow.platform.isHarmony;
    }

    private async _refreshRankVisibility(): Promise<void> {
        await this.flow.platform.detectHarmony();
        if (!this.isValid) return;
        this._applyRankVisibility();
    }
}
