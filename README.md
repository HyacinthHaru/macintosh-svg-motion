# Macintosh SVG Motion

用 SVG 复刻 macOS 的 Macintosh 40 周年动态壁纸。15 个原版场景和 6 个原创场景共用一套基于 512 × 342 的 1-bit 像素画面的引擎。

<p align="center">
  <img src="svg-exports/readme-preview.svg" alt="MacWrite、MacPaint 和 MacDraw 循环动画"><br>
  <sub>⬆️是的，你没看错<br>这些都是使用 SVG 进行的重构，没有用苹果自家的壁纸动效系统</sub>
</p>

[全部动画](svg-exports/)  ｜  [在线预览](https://haru.ac/macintosh-motion)

## 预览

克隆后，在本地用浏览器打开 `index.html`

你可以在参数面板可以调整背景色、镜头缩放、像素大小、圆角阴影等个性化设置

播放栏同样支持倍速和拖动进度。

找到合适的瞬间后可以使用「导出当前帧」，按当前取景和配色保存一张 SVG。

## 导出动画

批量导出需要 Node.js，使用随仓库提供的 `assets_v2.js`。在项目根目录运行以下命令。

```sh
node tools/export_all_svgs.mjs
```

脚本会按内置的浅粉预设和 1280 × 800 画幅重新生成 `svg-exports/` 中的 21 个文件

生成的内容将存在 `svg-exports/` 里

每份 SVG 都带有 CSS 动画，可以单独打开播放

## 重建资源包

在安装 NumPy 和 Pillow 后，可用 Python 3 从 `assets/` 重建 `assets_v2.js`。

```sh
python3 tools/build_assets_v2.py
```

重建过程会把六个原创场景的脚本和位图写到 `programs/` 和 `generated_bitmaps/`。

## 素材来源

原版素材来自 macOS 自带的 `WallpaperMacintoshExtension.appex`

这些素材是从本人正在使用的 MacBook 里提取出来的。为了验证一下现代 AI 的解包、重构、审美等综合能力，突发奇想做了这个。没想到效果不错，因此发出来供展示。使用了 Gemini 系列模型。

图片素材的版权归苹果公司所有