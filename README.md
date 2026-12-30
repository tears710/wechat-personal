# wechat-personal

**把本机微信桌面端数据变成可查询、可自进化的个人知识库——全程在你自己的机器上。**

[English](README.en.md)

解密 → 建模 → 实时感知 → 起草回复。无遥测、不上传聊天内容，全部只监听 `127.0.0.1`。

> **范围。** 只读**你本人**在**本机**的账号。不 Hook 微信、不说微信网络协议、不采集他人设备。聊天记录含他人隐私，衍生数据怎么用、怎么分享由你负责。

## 能做什么

| 能力 | 说明 |
| --- | --- |
| 取密钥 | macOS：克隆容器、ad-hoc 重签副本、lldb 在 `CCKeyDerivationPBKDF` 断点采参、逐库 HMAC 校验。原容器只读，回滚已验证。 |
| 解密 | SQLCipher 4 页级（4096 字节/页，reserve 80 = IV 16 + HMAC-SHA512 64）。 |
| 数据管理 | 消息、联系人、群、会话 → 本地 SQLite。搜索、浏览、打标、分类覆盖、归档/忽略、备注、置顶、CSV 导出。 |
| 渠道分类 | 会话按入口分：群 / 单聊 / **公众号** / **小程序通知** / 系统 / 企业微信。规则显式（`gh_` 前缀、微信自己的服务通知号、纯卡片账号按 `appmsg` 的 33/36 与 5 分流）。 |
| 分类与标签 | AI 先判群分类；你可以增删改名分类、给它填匹配词让它参与自动判定，并按会话或批量覆盖。标签有独立注册表，带颜色、备注、改名/合并、删除，改动会传播到所有会话与联系人。人工改动立刻可见，不用等重建。 |
| 个人本体 | `我 / 联系人 / 群 / 机构 / 项目`，关系**与动作**均由聊天记录推导。规则显式、可覆盖。 |
| 知识图谱 | AntV G6：辐射 / 力导向 / 网格 / 圆形 / 分类聚合五种视图，实体与关系筛选、活跃窗口、邻居聚焦（1–3 跳）、搜索定位、拖动固定、展开群成员、小地图、右键菜单、PNG / JSON 导出。 |
| 关系强度 | 群↔我、联系人↔我 的可解释打分：参与度、双向平衡、回复时延、共同群、新鲜度。人工标签优先。 |
| 需要我 | 识别要你回复的内容（催办/待确认/请求/提问/点名），带紧急度与等待时长。一键把草稿填进微信——**不发送**。 |
| 人设 | 从你自己的消息孵化说话风格与事实记忆；自进化并留版本；`IDENTITY.md` / `SOUL.md` / `MEMORY.md` 可编辑、可切版本。 |
| 脱敏 | `关 / 轻 / 演示`，服务端统一改写，导出与截图同样安全。脱敏开启时禁止发送。 |
| 鉴权与审计 | 本机密码（强度策略 + 连续失败指数锁定）与会话 Cookie（HttpOnly、SameSite=Strict，按设备列出并可逐个下线）。MCP/CLI 用个人访问令牌：`wxp_` 前缀 + 校验和、只显示一次、**必须过期**（默认 90 天，上限 365 天）、按能力授权、轮换带宽限期、吊销保留审计记录、记录最近使用时间与来源。Cookie 写操作校验同源。所有写操作与敏感读取留痕。 |
| 自动回复设置 | 按会话配置 + 全局闸门继承、干跑、每次尝试前重验、幂等键、失败熔断。 |
| 模型接入 | 内置 51 个渠道预置（国内官方、国际官方、聚合网关、本地推理、自建网关）。多协议（OpenAI Completions / Responses、Anthropic Messages、Ollama）、凭据引用（钥匙串/环境变量/本机）、模型发现、按用途路由与回退。 |
| 智能体兜底 | 没配渠道、或渠道全部失败时，AI 能力走本机已登录的智能体 CLI：**qodercli（默认）**、qoderclicn、Codex、Claude Code、Pi、OpenCode、DeepSeek Harness、WorkBuddy、Gemini。用它们自己的账号与额度，本项目不再存一份密钥。 |
| 插件 | 场景化能力走插件、不进内核：`plugins/` 下的目录获得专属 scope（`<id>.read/write`）、`/api/plugin/<id>/` 路由、MCP 工具、界面页签与设置管理页——同一套令牌、同一本审计。 |
| CRM（插件） | 示例插件：单人创作者的商务管线——线索扫描、商机看板（AI 自动推进）、报价单、档期与路线、应收、可挂 Obsidian 的案例库。 |
| 入口 | Web 控制台、MCP Server、CLI——同一份数据、同一套令牌。 |
| 桌面 | Rust + Tauri 壳；启动时拉起本地服务，退出时回收。 |

## 演示视频、截图与使用说明

**[89 秒功能演示](docs/demo.mp4)** —— 画面数据全部来自**虚构演示数据**（`npm run demo`），不含任何真实账号或对话。无背景音乐，只有音效；Remotion 工程在 [`video/`](video/README.md)。

| | |
| --- | --- |
| ![概览](docs/screenshots/01-overview.png) | ![图谱](docs/screenshots/09-graph.png) |
| ![渠道](docs/screenshots/03-chats-official.png) | ![模型](docs/screenshots/12-models.png) |

完整说明：[docs/USAGE.md](docs/USAGE.md)。架构图（可交互 HTML，每个节点带源码行号证据）：[系统架构](docs/architecture/system-architecture.html) · [功能架构](docs/architecture/feature-architecture.html)。

## 快速开始

环境要求：macOS 13+、Node >= 22、Xcode 命令行工具、微信桌面端 4.x。

不想动自己的微信，只想先看看：

```bash
npm run demo        # 虚构数据，http://127.0.0.1:8790
```

```bash
# 0. 环境自检（只读）
node wxkey/wxmac.js doctor

# 1. 取密钥——会退出微信、克隆容器、跑重签副本
node wxkey/wxmac.js prepare
node wxkey/wxmac.js capture        # 可能需要扫码一次
node wxkey/wxmac.js verify
node wxkey/wxmac.js restore --relaunch

# 2. 解密与构建
node wxkey/wxmac.js decrypt
node core/build.js

# 3. 启动
node live/server.js                # http://127.0.0.1:8788
```

首次打开时 Web 控制台会引导同样的步骤。任何一步失败都可用 `node wxkey/wxmac.js restore` 回滚。

### 桌面版

```bash
npm run desktop:dev     # cargo run
npm run desktop:pack    # macOS: dist/*.app（release 二进制 + Info.plist + icns + ad-hoc 签名 + 内置服务代码）
```

Windows：

```powershell
powershell -ExecutionPolicy Bypass -File desktop\pack.ps1   # 便携目录 + zip
```

密钥捕获与自动填草稿**仅 macOS**（lldb + 辅助功能 + Vision OCR）。Windows 上控制台、MCP/CLI、本体、需要我、人设与回复草稿都可用；导入 macOS 产出的解密库即可。见 [docs/USAGE.md](docs/USAGE.md) §6。

### 命令行

```bash
node bin/wx login --token <token>
node bin/wx insights
node bin/wx needme
node bin/wx search "keyword" --limit 20
node bin/wx chats --tag <tag> --json
node bin/wx persona
node bin/wx export --type messages --chat <id> --out ./out.csv
node bin/wx taxonomy                  # 分类与标签及用量
node bin/wx providers                 # 内置渠道目录
node bin/wx agents                    # 智能体后端与安装状态
node bin/wx token-create --name mcp --scopes chats.read,messages.read --days 90
node bin/wx token-rotate --id <id> --grace 60
node bin/wx sessions                  # 活动登录（需 tokens.admin）
```

### MCP

```json
{ "mcpServers": { "wechat": {
  "url": "http://127.0.0.1:8788/mcp",
  "headers": { "Authorization": "Bearer <token>" } } } }
```

工具： `search_messages`, `list_chats`, `get_thread`, `list_contacts`, `get_mentions`, `list_needme`,
`suggest_reply`, `summarize_chat`, `get_ontology`, `get_relations`, `set_relation`,
`get_insights`, `get_persona`, `recall_memory`, `add_persona_fact`, `tag_chat`.
写工具需要对应作用域。

## 更新

两条通道，替换任何东西前都要显式确认：

- **release** —— 读 GitHub Releases 的 `release-manifest.json`，校验 **Ed25519** 签名与每个产物的 SHA-256，先暂存下载，再等你确认。
- **source** —— 工作区干净时 `git pull --ff-only`，然后重建。

在 设置 → 软件更新、`data/update.json` 或 `node bin/wx update config --repo owner/name` 配置。未配置公钥则拒绝安装。

维护者签名一次发布：

```bash
node tools/sign-release.js keygen --out ~/.wechat-personal/release-key.json   # 私钥，永不提交
node tools/sign-release.js sign --version 0.2.0 --key ~/.wechat-personal/release-key.json \
  --assets out/*.zip --out out/release-manifest.json
```

把 `release-manifest.json` 和产物一起上传到 GitHub Release，并把打印出的公钥交给用户。仓库 secret `RELEASE_SIGNING_KEY` 存了私钥文件内容时，`release` 工作流会自动完成这一步。

## 数据落点

```
data/                          派生快照、索引、配置、审计（0600，已 gitignore）
~/.wechat-personal/private/    keys.json 与解密库（0600）
```

密钥与解密库永不进仓库，任何接口都不回传。

## 已知限制

- **图片**：微信 4.x 存成加密 `V2` 容器。本项目不破解、也不去 CDN 取，这类项如实标注不可用。视频封面、已下载的视频与文件可以正常看。
- **语音**：silk 格式需转码后才能在浏览器播放。
- **时效**：新消息要等微信自身 WAL checkpoint 才可见。链路本身一轮约 2 秒。
- **取密钥**需要运行服务的进程具备「辅助功能」权限。

## 自测

```bash
node wxkey/sqlcipher4.js selftest   # 加密 → 解密 → 逐字节比对 + HMAC
node wxkey/capture.js selftest      # 用本地探针验证 lldb 采集链路（不碰微信）
```

## 参与贡献

见 [CONTRIBUTING.md](CONTRIBUTING.md)。四条底线：本地优先、不伪造结果、对外动作必须人确认、写后读回验证。

## 第三方代码

无运行时 npm 依赖。图谱渲染用的 AntV G6（MIT）已随仓库 vendored，见 [THIRD_PARTY.md](THIRD_PARTY.md)。

## 许可

[MIT](LICENSE)
