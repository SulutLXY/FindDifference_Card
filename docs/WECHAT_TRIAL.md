# weixin2026 微信小游戏适配试验

项目为 Cocos Creator **3.8.8**，不是可以直接交给助手运行的 H5 目录。微信分支沿用现有场景、界面按钮、玩法和素材，提供独立构建、助手预览、微信激励视频与好友分享适配。

## 微信运行时适配（2026-12-20）

2026-12-22 临时关闭：`platform-config.json` 的 `adsEnabled`、`rankingEnabled`、`dailySignInEnabled`、`favoriteEnabled`、`desktopEnabled`、`rewardEntriesEnabled` 均设为 `false`。排行榜入口及成绩上报停用；激励视频、插屏及预加载停用，不自动发放广告奖励。复活、视频补体力、双倍签到、视频解锁和视频型惊喜奖励暂不提供，各页面小视频图标已隐藏。主页七日签到、收藏游戏、添加桌面入口隐藏，签到自动弹窗与收藏回访奖励停用；设置页与结算页底部三个入口隐藏。主页分享、订阅入口及收藏册保留；自然通关、体力自然恢复及已有提示/加时道具继续使用。恢复这些功能时需同时恢复预制体中的入口和图标显示设置。

2026-12-23 修正入口可见性：主页排行榜保留预制体 `BtnRank._active` 的初始状态；打开主页和异步平台检测不会激活预制体里隐藏的按钮。设置、胜利/失败页不再主动显示 `moneyTool`，即使旧配置缺少功能开关，也保留预制体隐藏状态。

0.1.7.2 补充：六个功能开关改为只有明确 `true` 才开启，配置尚未加载、字段缺失、旧配置均默认关闭；即使实际实例中的排行榜、设置/结算入口和体力视频图标初始为显示，也会由运行时代码关闭。预览底部 `FooterEnv` 显示 `0.1.7.2`，启动控制台 `[PlatformService] 平台配置已加载` 输出实际开关值，可核对是否加载新脚本。`test:disabled-features` 增加完整界面类与预制体节点树的生命周期回归；引擎使用替身，不代表已在用户本机 Creator 中完成画面验证。

- AppID：`wx7c7e3f35df755fdf`，构建默认配置已接通。
- 微信激励视频复用广告实例；每次请求绑定自己的关闭/错误监听，完成、取消、失败时解除监听。重复点击不会启动并发广告。
- 首次 `show` 失败后最多执行一次 `load → show`；同步异常、Promise 拒绝、无效广告实例均返回失败结果。加载/调起超过 15 秒会取消请求并释放实例，迟到的加载结果不会再次调起广告；展示成功后取消加载计时器，等待真实关闭回调。
- 仅 `onClose` 明确返回 `isEnded: true` 时发奖。取消、缺少结束状态、错误与超时不发奖；微信不采用历史 `rewardOnAnyClose` 开关。提示、复活、解锁仍经现有 `GameFlow.requestReward` 处理暂停与奖励。
- 配置加载后注册右上角「发送给朋友」菜单，读取当前关卡作为分享参数；按钮分享同步编码关卡 key，捕获 SDK 异常。分享只表示请求打开面板，不据此判定发送成功或发放奖励。
- 场景销毁时取消微信广告请求、释放广告实例并解除菜单监听。抖音广告与 H5 无广告流程继续独立处理。

`npm run test:wechat` 同时执行启动模板/构建校验和微信运行时 SDK 模拟测试。另已回归 H5、抖音手机/鸿蒙/PC 广告行为；这些测试不代表真实广告展示、真机分享或引擎构建已完成。

## 本机准备

在安装了 Creator 3.8.8 的 Windows/Mac 机器上打开本分支，先让编辑器完成资源导入。

```sh
npm ci
npm install --global @weadmin/minigame-helper
```

复制 `config/wechat.example.json` 为 `config/wechat.local.json`，填写：

- `creator`：Creator 3.8.8 可执行文件的绝对路径。
- `appid`：已配置为 `wx7c7e3f35df755fdf`，并同步到微信构建模板与 `assets/resources/configs/platform-config.json`。本地配置未填写或留空时，构建脚本自动读取平台配置中的 `wechatAppId`；填写其他值可覆盖构建 AppID。此 ID 须对应微信**小游戏**，不能使用抖音 ID 或别人的测试 ID。
- `server`：本次微信构建的 HTTPS 资源目录。建议单独使用例如 `https://你的域名/games/ndzdk/wx/0.1.7/`，不直接引用已有抖音产物。
- `helper`：默认 `minigame-helper`；也可指定 npm 包内 `cli/index.js` 的绝对路径。

`COCOS_CREATOR_PATH` 和 `MINIGAME_HELPER_PATH` 环境变量可覆盖对应路径。真实上传密钥不写入此配置、不提交到 Git。

## 源码验证与构建

```sh
npm run test:wechat
npm run wechat:doctor
npm run wechat:build
```

构建脚本每次创建独立的 `build/wechat-trial/run-*/` 目录，通过 Creator 的 `--project` / `--build configPath=...` 构建微信目标。主场景 UUID 从现有 `game.scene.meta` 读取；启用 MD5、竖屏和 debug，不重写抖音或 Web 的构建配置。成功退出码按 Creator 文档识别为 **36**。

只有包内入口、微信 AppID、平台标识及本次远程 Bundle 配套检查通过后，才更新 `local/wechat-trial/latest-build.json`。历史构建不会被当作本次成功产物。

## 运行真实游戏包

```sh
npm run wechat:check
npm run wechat:preview
npm run wechat:logs
npm run wechat:screenshot
```

也可以使用编辑器构建的目录：`npm run wechat:preview -- "D:/项目目录/build/wechatgame"`。日志、截图和停止命令支持同样的目录参数；`npm run wechat:stop` 停止本地预览。

这些入口只做本地预览，不上传、不提审、不发布。助手没有替代 Cocos 的资源导入、场景编译和引擎构建能力。

工程现有大量资源为远程 Bundle：真机运行前，须把同次构建的完整 `remote` 内容部署至 `server` 下的 `remote/`，在微信后台配置对应的资源下载合法域名。本地文件校验通过不代表 CDN 已部署，也不代表断网可玩；不能仅因没有联机对战就将项目申报为纯离线单机。

真机预览需要本人在开发者助手中配置 AppID 与代码上传密钥，并按后台要求设置上传 IP 白名单。密钥由助手的权限配置保存，不粘贴到聊天或版本库。

## 已发现的差异与验证范围

- 微信启动模板原来使用 `info.devicePixelRatio` 再乘画布尺寸，而微信系统信息提供 `pixelRatio`。用像素比 3 的设备信息执行原模板时，模拟画布宽高变为 NaN。已移除重复 DPR 处理，让 Cocos screen adapter 负责像素密度；原有方向纠正与 Android 延后一帧启动保留。
- `test:wechat` 执行实际 EJS 模板，覆盖 iOS、Android、开发工具和不同像素比。引擎与 SDK 为测试替身，不能视为真实微信渲染测试。
- `assets/resources/configs/platform-config.json` 中微信广告位仍为空。当前缺少广告配置时会提示未配置，不自动赠送广告奖励。实际广告和分享须用自己的账号真机验证。
- 订阅、添加桌面、侧边栏奖励等部分功能依赖抖音接口；本轮保留原入口和已有降级提示，没有将其伪装为微信已支持能力。排行榜在微信使用现有本地回退，并非已接入微信好友榜。
- 本轮不变更未开放的宠物入口，也不扩展猫咪养成玩法。
- 当前执行环境没有 Cocos Creator 3.8.8，尚未完成引擎构建、游戏画面预览、Android/iOS 真机测试或平台提审。

## 参考

- Cocos 命令行构建：https://docs.cocos.com/creator/3.8/manual/zh/editor/publish/publish-in-command-line.html
- Cocos 微信构建：https://docs.cocos.com/creator/3.8/manual/zh/editor/publish/publish-wechatgame.html
- 微信小游戏开发者助手：https://marketplace.visualstudio.com/items?itemName=WeixinMiniGame.weixin-minigame-helper
- 微信官方 API 类型与示例：https://github.com/wechat-miniprogram/minigame-api-typings/blob/master/test/game.test.ts
