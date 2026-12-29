---
name: 个人数据台 (wechat-personal console)
description: 本地微信数据的安静控制台：三层表面、单一静谧蓝紫、克制而精密的控件。
colors:
  brand: "oklch(0.5608 0.1945 256.41)"
  ink: "oklch(0.141 0.005 285.823)"
  ink-muted: "oklch(0.505 0.016 285.938)"
  ink-faint: "oklch(0.55 0.016 285.938)"
  surface: "oklch(1 0 0)"
  surface-canvas: "oklch(0.988 0 0)"
  surface-shell: "oklch(0.9644 0.0013 286.375)"
  surface-hover: "oklch(0.967 0.001 286.375)"
  surface-selected: "oklch(0.95 0.002 286.375)"
  border: "oklch(0.945 0.003 286.32)"
  focus-ring: "oklch(0.705 0.015 286.067)"
  success: "oklch(0.55 0.16 145)"
  warning: "oklch(0.75 0.16 85)"
  info: "oklch(0.55 0.18 250)"
  destructive: "oklch(0.577 0.245 27.325)"
typography:
  display:
    fontFamily: "Inter, -apple-system, SF Pro Text, PingFang SC, sans-serif"
    fontSize: "36px"
    fontWeight: 650
    lineHeight: "40px"
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Inter, -apple-system, SF Pro Text, PingFang SC, sans-serif"
    fontSize: "18px"
    fontWeight: 600
    lineHeight: "28px"
  body:
    fontFamily: "Inter, -apple-system, SF Pro Text, PingFang SC, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: "20px"
  label:
    fontFamily: "Inter, -apple-system, SF Pro Text, PingFang SC, sans-serif"
    fontSize: "13px"
    fontWeight: 500
    lineHeight: "18px"
  mono:
    fontFamily: "Geist Mono, JetBrains Mono, ui-monospace, Menlo, monospace"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: "18px"
    fontVariantNumeric: "tabular-nums"
rounded:
  xs: "3px"
  sm: "4px"
  md: "6px"
  lg: "8px"
  xl: "12px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.brand}"
    textColor: "{colors.surface}"
    rounded: "{rounded.lg}"
    padding: "0 10px"
    height: "32px"
    typography: "{typography.label}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: "0 10px"
    height: "32px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    height: "32px"
  chip-status:
    backgroundColor: "color-mix(in oklab, {colors.brand} 12%, transparent)"
    textColor: "color-mix(in oklab, {colors.brand} 92%, {colors.ink})"
    rounded: "{rounded.pill}"
    height: "20px"
    padding: "0 8px"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: "0 10px"
    height: "32px"
  input-filled:
    backgroundColor: "{colors.surface-shell}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    height: "32px"
  card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.xl}"
    padding: "16px"
  nav-item:
    backgroundColor: "transparent"
    textColor: "{colors.ink-muted}"
    rounded: "{rounded.lg}"
    height: "36px"
    padding: "0 8px"
    typography: "{typography.label}"
---

# Design System: 个人数据台 (wechat-personal console)

## 1. Overview

**Creative North Star: "The Quiet Console（安静的控制台）"**

这是一个高密度数据工具，但视觉从不喧哗。整套系统建立在「三层表面 + 单一强调色」上：外壳（app-shell）最暗、页卡（page-canvas）居中、表面（surface）最亮，层级靠表面明度差而不是阴影堆叠；所有强调只来自一个静谧蓝紫（oklch 0.56 0.19 256）。信息密度优先于装饰：36px 行高的列表、微字号的角色化排版、mono 数字，让一屏装下更多真实数据。产品人格是「克制 · 专业 · 可信」——界面说中文、说具体话，错误永远带下一步，从不伪造状态。

系统显式拒绝：深蓝+霓虹+网格的「科技大屏」皮肤、黑金科技皮肤、丑陋的传统桌面 GUI、渐变文字、玻璃拟态卡片、hero-metric 模板、等宽卡片网格、全大写字距 eyebrow（见第 6 节）。双主题是同构的：深色主题沿用同一批令牌名，只反转明度带、保留色相与色度（规范源在 [web/tokens.css](web/tokens.css) 的 `.dark` 块，frontmatter 记录浅色为规范值）。

**Key Characteristics:**
- 三层表面明度分层表达层级，阴影只作环境光
- 单一品牌色「静谧蓝紫」承载全部强调：选中、主按钮、图表主序列、图谱「我」节点
- 角色化字号阶梯（micro/caption/label/body/title/display），行高 36px 的列表密度
- 数字、时间、ID 一律 mono + tabular-nums
- 控件克制而精密：120–180ms 过渡、ease-out、按下 1px 位移
- OKLCH 是颜色唯一书写格式；语义色只以低透明度染色表面

## 2. Colors: The Quiet Slate Palette

一句话：冷静的石墨灰阶里，一个安静的蓝紫说话。

### Primary
- **静谧蓝紫** (oklch(0.5608 0.1945 256.41))：全系统唯一强调色。主按钮、当前选中、未读徽章、消息「我」气泡的淡染、图表主序列、图谱 halo。稀有性就是它的力量——一屏里出现超过两处大块使用即为错误。

### Neutral
- **墨色 Ink** (oklch(0.141 0.005 285.823))：正文文字。近黑带一丝冷灰，不是纯黑。
- **雾墨 Muted Ink** (oklch(0.505 0.016 285.938))：次要文字、表头、描述行。对比度 5.89:1。
- **浅墨 Faint Ink** (oklch(0.55 0.016 285.938))：时间戳、placeholder、系统消息、KPI 副文本（浅色 4.87:1 / 深色 0.62 → 4.85:1，2026 审计后收紧达标）。
- **表面 Surface** (oklch(1 0 0))：卡片、输入框、消息气泡——最亮层。
- **页画布 Canvas** (oklch(0.988 0 0))：页卡底色，内容滚动区。
- **外壳 Shell** (oklch(0.9644 0.0013 286.375))：应用外壳与侧栏底色，最暗的中性层。
- **悬停/选中** (oklch(0.967…) / oklch(0.95 0.002…))：行与导航项的状态表面。
- **边框 Border** (oklch(0.945 0.003 286.32))：1px 静态分隔。
- **聚焦环 Ring** (oklch(0.705 0.015 286.067))：`:focus-visible` 描边与输入框 3px 光晕。

### Semantic（只染表面，不做正文）
- **成功** (oklch(0.55 0.16 145))、**警示** (oklch(0.75 0.16 85))、**信息** (oklch(0.55 0.18 250))、**危险** (oklch(0.577 0.245 27.325))：用于 chip、徽章、横幅，一律 `color-mix(in oklab, 色 12–20%, transparent)` 作底、同色系加深作字。破坏性文字（错误标题）可例外直接用语义色。

### Named Rules
**The One Accent Rule.** 静谧蓝紫是唯一的大声颜色。它出现的地方必须是「当前最重要的一件事」：主按钮、当前选中、未读数。同一屏内大块品牌色面积 ≤10%。
**The Tint Rule.** 语义色永远以 12–20% 透明度染底；文字用 `color-mix(语义色 + 前景色)`，配比以实测对比度 ≥4.5:1 定（浅色主题语义色占 64–94%，深色主题因前景色反转为白自动达标）。禁止整块饱和语义色面板。
**The AA Floor Rule.** 正文与 11–13px 状态文字对比度 ≥4.5:1。新增文字颜色先算对比度再上屏；faint 以下不得承载正文。

## 3. Typography: One Family, Role-Named Sizes

**Body/Title/Label Font:** Inter（fallback：-apple-system、SF Pro Text、PingFang SC、Hiragino Sans GB）
**Mono Font:** Geist Mono（fallback：JetBrains Mono、ui-monospace、Menlo）

**Character:** 一套 Inter 打天下，靠字号+字重对比（600/650 vs 400/500）分层；数字进 mono。中文由 PingFang SC 兜底，与 Inter 的冷灰气质一致。

### Hierarchy
- **Display** (650, 36px/40px, -0.02em)：登录页大标题。产品页几乎不用——工具不需要喊。
- **Title** (600, 18px/28px)：卡片区块标题。16px 变体（title-sm）用于面板标题。
- **Body** (400, 14px/20px)：正文、消息气泡。prose 行长 65–75ch；表格与数据可更密。
- **Label** (500, 13px/18px)：按钮、导航项、表单标签、列表主名。12px caption 用于描述，11px micro 用于元数据。
- **Mono** (400, 13px, tabular-nums)：所有数字、时间戳、ID、代码、命令行示例。

### Named Rules
**The Mono Numbers Rule.** 计数、金额、时间、版本、令牌前缀一律 `--font-mono` + `font-variant-numeric: tabular-nums`。数字不用 Inter。
**The No-Shout Rule.** 字号阶梯到 36px 封顶；产品界面里 display 级禁止出现。层级靠 600/650 字重与字号差表达，不靠全大写（scope-group 的大写 h6 是唯一例外，仅限设置页能力分组）。

## 4. Elevation: Tonal First, Ambient Shadows

深度首先靠表面明度分层：shell (0.96) < canvas (0.99) < surface (1.0)，深色主题反向同构。阴影是环境光，不是结构——静止表面永远只用 1–2px 微阴影让卡片「贴」在画布上；大阴影属于浮层（抽屉、菜单、toast、图谱全屏），让它们物理上「离开」表面。

### Shadow Vocabulary
- **surface-shadow** (`0 1px 2px rgb(15 23 42 / 0.04), 0 1px 1px rgb(15 23 42 / 0.03)`)：卡片、页卡、输入框的默认环境光。
- **menu-shadow** (`0 8px 24px rgb(15 23 42 / 0.08), 0 2px 6px rgb(15 23 42 / 0.05)`)：下拉菜单、图谱图例、右键菜单。
- **floating-shadow** (`0 16px 40px rgb(15 23 42 / 0.14), 0 3px 10px rgb(15 23 42 / 0.08)`)：抽屉、toast、全屏图谱。深色主题加大到 0 20px 48px / 46%。

### Named Rules
**The Floating-Only Rule.** blur ≥16px 的阴影只出现在脱离文档流的浮层上。静止卡片配大阴影 = 幽灵卡，禁止。
**The Border-Shadow Pair Rule.** 卡片可以「1px 边 + surface-shadow」；任何元素不得「1px 边 + ≥16px 大阴影」并用作装饰。

## 5. Components: 克制而精密

所有交互组件 120–180ms 过渡、ease、无弹跳；按下 `translateY(1px)`；`:focus-visible` 全局 2px ring（输入类组件例外：边框变色 + 3px 同色光晕）。

### Buttons
- **Shape:** 圆角 8px（lg）；高度 32px（sm 28px，lg 36px），宽图标钮同高。
- **Primary:** 静谧蓝紫底 + 白字，无边框；hover 混入 10% ink。
- **Secondary:** surface 底 + 1px border + ink 字；hover 表面换 hover 色。
- **Ghost:** 透明底；hover 才显 surface-hover。
- **Danger:** secondary 形态 + destructive 字色与 30% 边。破坏动作永远先 confirm。

### Chips
- **Style:** 20px 高、999px 药丸、11px/500 字；语义族用 Tint Rule 染色；默认灰底雾墨字。
- **State:** 携带状态语义（生效中/已过期/待处理）；可携带 × 移除钮（必须有 aria-label）。

### Cards / Containers
- **Corner:** 12px（xl）。
- **Background:** surface + 1px border + surface-shadow；页卡同规则但用 canvas 底。
- **Internal Padding:** 12–16px；行内条目用 checkline（36px 行高 + 底部 1px 分隔）。

### Inputs / Fields
- **Style:** surface 底、1px border、8px 圆角；侧栏内用 filled 变体（shell 底、无边框）。
- **Focus:** border 变 ring 色 + `0 0 0 3px` 22% 光晕，替换全局 outline。
- **Disabled:** opacity .5 + not-allowed。

### Navigation
- **三层外壳（signature）：** 52px 图标轨（rail）+ 264px 列表面板（panel）+ 页卡（page）。侧栏、列表、内容各自滚动，页面永不滚。⌘1–8 直达页签，⌘\ 折叠。
- **导航项：** 36px 高、8px 圆角、label 字号；激活用 surface-selected 底 + 550 字重，从不用品牌色染整行。

### Drawer（signature）
- 400px 右侧抽屉 + scrim（oklch 0.14 / 32%）；编辑/详情一律进抽屉，不弹居中 modal。180ms `cubic-bezier(.16,1,.3,1)` 入场；Escape 与 scrim 点击关闭。

## 6. Do's and Don'ts

### Do:
- **Do** 新颜色先写进 [web/tokens.css](web/tokens.css) 的浅/深两块，再在组件里 `var()` 引用；对比度按 AA Floor Rule 先算再上。
- **Do** 数字用 mono + tabular-nums；空态写教学文案（「换个词或清掉筛选」）；错误带原因和下一步。
- **Do** 每个交互组件补全 hover / focus-visible / active / disabled 四态，再谈别的。
- **Do** 动效只表达状态：120–180ms、ease-out 系曲线；`prefers-reduced-motion` 全局兜底已就位，别绕开。
- **Do** 浮层用 fixed/portal 逃出滚动容器的裁剪；z-index 只用现有语义阶梯（45 scrim / 50 drawer / 60 menu / 80 toast / 90 fullscreen）。

### Don't:
- **Don't** 深蓝 + 霓虹 + 网格的「科技大屏」皮肤——PRODUCT.md 点名的反面教材。
- **Don't** 黑金科技皮肤、丑陋的传统桌面 GUI 气质、渐变文字、玻璃拟态卡片、hero-metric 模板、等宽卡片网格、全大写字距 eyebrow。
- **Don't** 在 CSS/JS 里硬编码色值（现有 #17171A/#2F6BE4/#fff/#000 散点是待清债务，别新增）。
- **Don't** 语义色整块饱和上底；不遵守 Tint Rule 的 chip 不是这个系统的。
- **Don't** 卡片圆角超过 16px、卡片配 ≥16px 阴影、border+大阴影并用作装饰。
- **Don't** 用居中 modal 承载编辑——抽屉是既定模式；modal 是最后手段。
- **Don't** 数字用 Inter 展示、正文用 faint 级灰、placeholder 用低于 4.5:1 的颜色。
