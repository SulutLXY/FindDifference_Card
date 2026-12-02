# 猫咪小窝与旅行：资源、页面骨架

本轮按参考图预留独立资源包及可编辑的页面预制体，供后续制作素材、拼装界面和实现逻辑。当前静态内容只用于排版，示例体力、小鱼干、已收集数、旅行时长和奖励数量不是业务配置。

## 远程包

- 资源根目录：`assets/CatHomeSources`。
- Asset Bundle 名称：`CatHomeSources`，优先级 7，无嵌套包。
- 独立构建配置：`settings/v2/packages/builder.json` → `CatHomeSourcesRemote`（编辑器显示“猫咪小窝远程包”）。小游戏远程开关已开启，抖音平台覆盖项也显式开启。Web/native 沿用现有项目配置习惯。
- 所有页面仅依赖包内的中性占位面板 `textures/ui/placeholder_panel.png` 和系统字体，不引用其他业务包的图片、字体、脚本或预制体。占位面板复制自项目现有面板，使用独立 UUID。
- 主页入口 `BtnCat` 现已接入 `GameFlow.showCatHome()`：点击后按需加载 `CatHomeSources` 中的 `prefabs/pages/CatHomeScreen`，不在启动时加载。加载路径省略扩展名。养成存档、奖励与旅行计时仍待功能设计后接入。
- 构建后需按项目既有流程将生成的远程包上传到实际使用的 CDN；本轮完成的是资源及构建配置准备。

## 页面制作入口

双击以下 `.prefab` 在 Cocos Creator 中编辑。页面设计尺寸沿用项目当前的 **750 × 1630**，根节点带铺满父节点的 Widget；局部排版为手工布局，后续可按美术素材和安全区继续调整。

| 文件 | 对应参考图 | 主要节点 |
| --- | --- | --- |
| `prefabs/pages/CatHomeScreen.prefab` | 小窝／日常互动 | `TopBar`、`Room/RoomBackground`、`Room/Window`、`Room/Door`、`Room/FurnitureRoot`、`Room/CatBed`、`Room/CatActor`、`Room/InteractionEffects`、`BtnCatSelect`、`BtnPostcards`、`CatStatus`、`BtnFeed`、`BtnPet`、`BtnPrepareTravel` |
| `prefabs/modals/CatSelectModal.prefab` | 图鉴／切换小猫 | `Dim`、`Window/Title`、`CollectedCount`、`CatGrid`、`CatCard1…6`、各卡片 `StateMarkers`、`BtnClose`、`BtnConfirm` |
| `prefabs/pages/TravelPrepareScreen.prefab` | 准备行囊／出发旅行 | `TopBar`、`TravelBackground`、`CatActor`、`Backpack`、`SuppliesPanel`（口粮加减、铃铛）、`DestinationPanel`（图片、时长、目的地列表占位）、`BtnStartTravel` |
| `prefabs/modals/TravelRewardModal.prefab` | 旅行归来／收取资源 | `Dim`、`Window/Title`、`Subtitle`、`RewardsRoot/RewardItem1…3`、`BtnClaim`、`RewardEffects` |

美术调整后的结构以实际预制体为准。宠物主页已显式挂载 `CatHomeScreen`，Inspector 中绑定了返回、门上的旅行入口、底部准备旅行、换猫、图鉴、喂食、逗猫及小猫显示节点；加载器保留自动挂载兼容。返回主页沿用现有广告规则。无需在主页或场景拖入远程预制体。

- 门上的旅行入口实际节点名为 `Placeholder`，与底部 `BtnPrepareTravel` 均打开旅行准备弹窗，背景保留小窝。弹窗使用半透明遮罩阻挡底层点击，运行时复用主页返回图标作为关闭入口。目的地切换仍等待目的地清单配置。
- 图鉴 `BtnPostcards` 和其子节点换猫 `BtnCatSelect` 打开现有猫咪图鉴弹窗；子按钮阻止点击冒泡。卡片可选，显示当前/选中标记，未解锁卡片保持锁定，关闭取消本次选择，确认后将选择保存到 `catHomeSelection`。保存失败保持原选择和弹窗，允许重试。
- 猫咪显示名可在组件 `Cat Names` 修改；立绘可按卡片顺序填入 `Cat Portraits`。目前猫咪图片未提供，默认占位图保持不变；选猫仍会更新状态文字及保存所选卡片，不会把卡片背景当作小猫立绘。
- 喂食、逗猫只更新状态文案并播放小猫缩放反馈，不扣除小鱼干、不改变体力和背包、不授予奖励。此范围由用户确认，经济和养成规则后续确定。

### 2026-12-02 旅行弹窗与倒计时

点击出门旅行会持久化 `catHomeTravel`（出发猫咪、开始与结束的毫秒时间戳），关闭准备弹窗并在小窝显示旅行中。时长默认在 4～8 小时之间选择，可在 `CatHomeScreen` 的 `Travel Min Hours` / `Travel Max Hours` 调整。期间底部准备按钮不可交互且背景置灰；原有 `Label` 保持“准备旅行”，独立子节点 `TravelCountdown` 显示 `旅行中 HH:MM:SS`。倒计时按绝对结束时间计算，退出或切页不暂停。

Cocos 预览（`cc/env.PREVIEW`）且旅行进行中时显示 `BtnCompleteTravel`，文案“立即完成”。发布构建隐藏此按钮，回调也校验 PREVIEW。自然到期或预览立即完成都会打开既有 `TravelRewardModal`。若离开小窝时到期，下次进入小窝再显示结果；保存失败保留旅行状态，允许重试。完成按钮和关闭按钮确认结果后清除该次旅行，恢复准备按钮。

本轮仍不接入经济奖励：完成弹窗隐藏示例奖励区，按钮显示“完成”，不按原占位数量发放货币、提示或明信片。

宠物页面纳入统一页面开关：打开时关闭主页，返回或跳到其他页面时隐藏宠物页。相同页面实例复用；加载失败可重新点击重试，加载过程中已离开当前入口时不会强制跳转。流程销毁时清理页面及其持有的预制体引用。脚本位于 `assets/scripts/cat-home/CatHomeScreen.ts`，主页按钮字段为 `LobbyScreen.btnCat`（不绑定也会自动查找 `BtnCat`）。

## 通用卡片模板

`prefabs/items/` 已提供：

- `CatCardItem.prefab`：小猫图鉴卡片，285 × 235。
- `DestinationCardItem.prefab`：目的地卡片，620 × 160。
- `RewardItem.prefab`：旅行奖励卡片，190 × 220。
- `PostcardItem.prefab`：明信片卡片，285 × 330。

各模板含 `Background`、`Icon`、`Name` 和默认隐藏的 `StateMarkers`。页面中的示例卡片目前是独立节点，方便直接调整；后续可以替换成这些模板的实例。

## 素材放置路径

以下路径均相对于 `assets/CatHomeSources/`，后续可在对应目录下按猫咪或目的地 ID 再建子目录。

| 路径 | 内容 |
| --- | --- |
| `textures/backgrounds/` | 小窝、旅行准备场景背景 |
| `textures/ui/` | 面板、按钮、弹窗框及其他公共界面图片 |
| `textures/icons/` | 体力、小鱼干、爱心、背包、铃铛、锁等图标 |
| `textures/cats/` | 小猫立绘、表情、图鉴头像及动作序列帧 |
| `textures/furniture/` | 猫窝、窗、门、摆件、家具 |
| `textures/food/` | 口粮与喂食相关物品 |
| `textures/destinations/` | 旅行目的地封面 |
| `textures/postcards/` | 明信片图片 |
| `textures/rewards/` | 奖励物品图片 |
| `audio/bgm/` | 小窝、旅行背景音乐 |
| `audio/ui/` | 按钮、选择、领取等界面音效 |
| `audio/cats/` | 猫叫、互动音效 |
| `audio/travel/` | 出发、归来、背包、奖励音效 |
| `animations/cats/` | 小猫动画片段 |
| `animations/room/` | 小窝互动动画片段 |
| `animations/travel/` | 旅行及奖励动画片段 |
| `effects/particles/`、`effects/textures/` | 互动爱心、出发、归来、领取等奖励特效及贴图 |
| `prefabs/room/` | 家具、猫窝、猫咪展示节点等子预制体 |
| `prefabs/effects/` | 可复用的互动和奖励特效预制体 |

宠物模块脚本位于 `assets/scripts/cat-home/`。粒子目录不预设特定插件，需确定目标平台渲染支持后再选择方案。

## 配置占位

`configs/system.json` 记录 bundle 名称、设计尺寸和页面/卡片加载路径，`status=scaffold`。其余配置仅含 `schemaVersion: 1` 和空的 `items` 数组：

- `cats.json`：猫咪清单。
- `foods.json`：口粮和食物清单。
- `destinations.json`：目的地清单。
- `postcards.json`：明信片清单。
- `rewards.json`：奖励清单。
- `furniture.json`：家具清单。

具体字段、解锁方式、产出数量、旅行时长、货币来源和养成存档规则，留到功能设计确认后实现；当前仅持久化已选择的猫咪卡片 ID。

## 本轮检查

已验证 8 份预制体的对象引用、节点父子关系、组件归属，检查资源 UUID 无重复、引用落在本包内，核对配置路径和抖音远程开关，原有构建配置保持一致。尚未在 Creator 中实际渲染预览或构建发布。

入口接线验证：`node tools/test-cat-home-navigation.cjs`，覆盖实际预制体按钮命名与布局保持、首次加载、重复点击、页面复用、返回、加载失败重试、过期导航、销毁回调及预制体引用释放。尚未做新构建与设备实测。

`tools/create-cat-home-scaffold.cjs` 是本轮的一次性生成脚本，目标目录已存在时会拒绝执行，避免覆盖后续手工制作的页面。
