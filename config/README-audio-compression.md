# 音频压缩

2026-12-16 素材替换：改用用户提供的 `寻宋记音频/音频/喵` 文件夹下四段 WAV，按 `喵.WAV → CatTips01.mp3`、`喵1.WAV → CatTips02.mp3`、`喵2.WAV → CatTips03.mp3`、`喵5.WAV → CatTips04.mp3` 替换。此次提高至 128 kbps MP3，保持 44.1 kHz、立体声、原始时长，不裁剪或调整音量。总大小 635192 → 62033 字节，减少约90.2%；原始WAV、已有资源UUID、随机播放逻辑不变。最新来源及校验结果见 `config/surprise-cat-audio-import.json`。需重新构建并上传远程 `MainGameSources` 包后试听。

2026-12-16：将 `D:\CocosCreator\Projects\猫叫` 的 CatTips01～04.WAV 转为 64 kbps、44.1 kHz、立体声 MP3，放入远程 `MainGameSources` 包的 `voice/GamePlay/CatTips01～04.mp3`。总大小 622904 → 30268 字节，减少约95.1%；解码时长及有效音量检查通过，源WAV保持原样。导入脚本为 `tools/import-cat-meows.py`，参数、原始/输出哈希、UUID与校验结果见 `config/surprise-cat-audio-import.json`。

惊喜猫咪准备素材时预加载这四段声音，静音时跳过；有效点击领取时随机播放一段，避免相邻重复。手势取消、重复触摸、暂停或已失效猫咪不会重复触发。使用现有短音效通道，按音效设置播放，切页/换关/销毁后的迟到回调取消；奖励及广告逻辑保持现有行为。预览及发布前需重新构建上传 `MainGameSources` 并试听。验证命令：`node tools/test-surprise-cat-audio.cjs`、`node tools/test-surprise-assist.cjs`、`node tools/test-surprise-chapter-skins.cjs`。

2026-10-01 压缩 assets 下 13 个音频，合计 2,883,538 → 1,622,238 字节。胜利、失败 WAV 改为 96 kbps 立体声 MP3，分别为 36,719 / 24,808 字节，解码时长仍为 3 / 2 秒。背景音乐和点击音效使用 64 kbps 立体声 MP3。未裁剪内容，保留混音声道。

原文件和 .meta 备份位于 `temp/audio-compression/originals-1790836661162`，压缩清单位于 `temp/audio-compression/report.json`，均不进入 assets 构建资源。

资源 UUID 保留，GameFlow 的加载路径不含扩展名，无需修改；胜利/失败播放时的背景音乐 50% 音量逻辑继续使用 AudioSource 播放事件。

重新导入资源并预览或构建后生效，已发布远程资源需重新构建并上传。

`node tools/generate-result-sounds.cjs` 现在直接生成压缩 MP3，原始 WAV 仅保存在 temp 中。生成/压缩工具需要 FFmpeg，可设置环境变量 `FFMPEG_PATH` 为可执行文件路径，或使用当前 `temp/audio-compression/deps/imageio_ffmpeg/binaries` 中的工具。

`node tools/compress-audio.cjs` 会备份后逐个编码，并校验解码时长、有效样本、音量范围及 UUID；体积减少不足 5% 的文件不会再次替换，以免重复有损压缩。音频格式转换后仍需在 Cocos 预览和目标设备上试听。
