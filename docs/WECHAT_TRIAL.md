# weixin2026 微信小游戏适配试验

项目为 Cocos Creator **3.8.8**，不是可以直接交给助手运行的 H5 目录。保留现有场景、界面按钮、玩法、素材和抖音/Web 构建配置；本轮只修复微信启动模板的画布像素比问题，并建立独立构建与助手预览入口。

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
