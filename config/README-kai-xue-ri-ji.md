# 开学日记章节导入（2026-12-03）

- 源目录：`D:\CocosCreator\关卡\开学日记`，保持只读。按 1～30 的文件夹编号导入 30 关，共 458 个原始差异点。
- 章节 ID：`kai-xue-ri-ji`；独立远程 Bundle：`assets/Bundle/levels/kai-xue-ri-ji`。沿用项目小游戏远程配置，优先级 7。
- 2026-12-16 调整入口至“网络热点”之后，作为当前最新章节显示在第二位，标记为新章节。实体章节顺序及已有 ID 保留；沿用首关免费、通关开放下一关及视频跳关规则。后续增量导入不会覆盖人工调整的入口顺序。
- 60 张 PNG 使用现有 Photoshop 实际品质 8/12 导出为 1024×672 JPEG，整图缩放，不裁剪玩法画面；差异点坐标和半径原样保留。
- 各关缩略图位于章节包 `thumbnails/<关卡拼音>/icon.jpg`，尺寸 306×200。未提供独立封面，暂用第一关“宿舍查寝”上图生成 612×400 封面：`assets/Bundle/chapter-covers/kai-xue-ri-ji-icon.jpg`。
- 逐关来源、图片哈希、源标注哈希与 UUID 记录在 `config/kai-xue-ri-ji-import.json`。暂无专属收藏和音效配置，使用已有公共行为。
- 字体增加 56 个字符，保留原有 1081 个字符，共 1137 个，TTF 为 288812 字节，字体 UUID 和元数据不变。记录见 `config/title-font-update-kai-xue-ri-ji.json`。字体工具现会保留已安装子集的所有字符，避免增量更新删掉旧标题用字。

## 更新资源

```powershell
python tools/import-kai-xue-ri-ji.py
powershell -NoProfile -ExecutionPolicy Bypass -File tools/export-content-jpeg.ps1 -Manifest temp/content-jpegs-kai-xue-ri-ji/jobs.json
python tools/import-kai-xue-ri-ji.py --apply
python tools/build-manifest.py
python tools/subset-title-font.py --install
```

重复导入保留 UUID，独立封面默认保留；只有明确需要从第一关重新生成封面时才使用 `--refresh-cover`。导出中间文件位于已忽略的 `temp/` 下。

## 校验与发布

已通过：`python tools/import-kai-xue-ri-ji.py --check`（零变更）、`python tools/test-kai-xue-ri-ji.py`、清单生成器五项单元测试、章节入口/解锁回归、全章节远程资源布局检查、章节标签检查和首包/玩法资源加载检查。标题字形轮廓与字宽检查通过，新旧标题均无缺字。

全项目当前 16 个实体章节、9 个顶层入口、466 关。全量生成器成功写入索引，但因其他旧章节已有 8 处标注坐标越界返回 1；新增章节无越界，未修改旧章节标注。

发布时需构建并上传 `kai-xue-ri-ji`、`chapter-covers`、更新后的 `MainGameSources` 字体资源包和包含新索引的主包。本轮未执行正式构建或设备预览。
