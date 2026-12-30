# 功能演示片工程

成片：[`docs/demo.mp4`](../docs/demo.mp4) · 89s · 1920×1080 · 30fps · 无 BGM，只有音效。

画面里的数据**全部虚构**，由 `tools/demo-fixture.js` 生成，不含任何真实微信账号或对话。
设计与分镜判断记录在 [DESIGN.md](DESIGN.md)。

## 重新渲一遍

```bash
# 1. 起演示实例（另一个终端）
npm run demo                      # 虚构数据 → http://127.0.0.1:8790

# 2. 采素材（1920×1080 @2x 真实页面纹理）
SHOT_W=1920 SHOT_H=1080 SHOT_OUT=video/public/textures/live npm run screenshots

# 3. 渲染
cd video
npm install
npx remotion render src/index.ts Demo out/demo.mp4
```

`remotion.config.ts` 里指定了系统 Chrome——Remotion 默认会去下载 headless shell，
在国内网络下会长时间卡住。换机器时改那一行的路径，或用 `--browser-executable` 覆盖。

## 结构

| 路径 | 作用 |
| --- | --- |
| `src/Demo.tsx` | 分镜表 `SHOTS`、相机键、音效钉帧表 `CUES` |
| `src/lib/Look.tsx` | 视觉与动效 tokens，取自产品 `web/tokens.css` |
| `src/lib/PageCam.tsx` | 2.5D 页面相机（来自 video-shotcraft，画布色已换成本产品的） |
| `src/lib/BigCaption.tsx` | 60px 主字幕 + 36px 副标题 |
| `src/workbench.ts` | 动效工作台清单：镜头 / 音效拆成多轨，字卡文案可视化改 |
| `public/textures/live/` | 9 张真实页面纹理（3840×2160） |
| `public/audio/sfx/` | 5 个 Freesound CC0 音效 + 来源清单 + 实测分析 |

## 音效来源

全部 CC0，来源、作者、素材页、许可 URL、SHA-256 与音频实测在
[`public/audio/sfx/audio-manifest.json`](public/audio/sfx/audio-manifest.json)，
署名清单在 [`FREESOUND-CREDITS.md`](public/audio/sfx/FREESOUND-CREDITS.md)。
下载的是 Freesound 的高质量 MP3 预览，不是上传者的原始无损文件。

## 改文案不用动代码

在 `video/` 目录下（作者本机命令，工作台来自个人工具链，不在仓库里）：

```bash
node ~/.qoder-cn/skills/video-shotcraft/workbench/scripts/open.mjs .
```

浏览器打开 http://localhost:5198，片子已按镜头 / 字幕 / 音效拆成多轨，
字卡文案、时长、变速、音量逐项可视化调，改完点「导出成片」。