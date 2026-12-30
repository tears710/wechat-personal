# 使用说明

本文覆盖：装什么、怎么起、每个页面能干什么、命令行与 MCP 怎么接、Windows 怎么用、出问题怎么查。

截图与[演示视频](demo.mp4)全部来自**虚构演示数据**（`npm run demo`），不含任何真实账号或对话。
视频 89 秒、1920×1080、无背景音乐；工程与重渲方法见 [`video/README.md`](../video/README.md)。

---

## 1. 装什么

| 依赖 | 用途 | 缺了会怎样 |
| --- | --- | --- |
| macOS 13+ | 密钥捕获与解密、自动填草稿 | Windows / Linux 上这两项不可用，其余照常 |
| Node ≥ 22 | 服务、构建、CLI（用内置 `node:sqlite`，无第三方运行时依赖） | 起不来 |
| Xcode Command Line Tools | `lldb` 取密钥、`swiftc` 编 OCR/点击器 | 取密钥与自动填草稿不可用 |
| 微信桌面版 4.x | 数据来源 | 无数据可导 |
| 辅助功能权限 | 自动填草稿（给运行服务的进程） | 填入动作失败，草稿仍可手动复制 |

Windows 侧另需 WebView2 Runtime（Win11 自带）。

---

## 2. 三种起法

### 2.1 先看效果（不碰你的微信）

```bash
npm run demo
```

生成一份完全虚构的数据（约 8500 条消息 / 29 个会话 / 10 个群，覆盖公众号、小程序通知、系统号、企业微信），起在 **http://127.0.0.1:8790**。首次进入设一个密码即可。

演示实例关掉了后台感知（`WX_LIVE=0`），不会去读你的真实微信库。

### 2.2 导入自己的数据（macOS）

```bash
node wxkey/wxmac.js doctor            # 只读体检
node wxkey/wxmac.js prepare           # 退出微信、克隆容器、重签副本
node wxkey/wxmac.js capture           # lldb 断点取密钥，可能要扫一次码
node wxkey/wxmac.js verify            # 逐库 HMAC 校验
node wxkey/wxmac.js restore --relaunch # 回滚原容器并重启微信
node wxkey/wxmac.js decrypt           # 页级解密
node core/build.js                    # 建索引 + 本体 + 快照
npm run serve                         # http://127.0.0.1:8788
```

任何一步失败都能 `node wxkey/wxmac.js restore` 回到原状。原始容器全程只读，`/Applications/WeChat.app` 永不修改。

页面首次进入会走同一套向导，不用记命令。

### 2.3 桌面版

```bash
npm run desktop:dev     # 开发运行
npm run desktop:pack    # macOS：dist/个人数据台.app
```

Windows 见第 7 节。桌面壳只做三件事：起本地服务、开窗口指向回环地址、退出时收掉子进程。服务代码随包携带，换台机器也能开。
壳内 WKWebView 不处理新窗口：`target="_blank"` 链接（如多账号页「桌面」noVNC）在桌面版统一交系统默认浏览器打开，普通浏览器行为不变。

### 2.4 本机安装（复用已有数据）

```bash
npm run desktop:pack                            # 产出 dist/个人数据台.app
cp -R dist/个人数据台.app /Applications/
APP="/Applications/个人数据台.app/Contents/Resources/app"
ln -s "$PWD/data-active" "$APP/data-active"     # 派生数据指向仓库现有目录
ln -s "$PWD/data-global" "$APP/data-global"     # 登录态/账号注册表跨包共享
open /Applications/个人数据台.app
```

两条符号链接是本机配置，不写进包体：新机器不建链接，首启走初始化向导用自己的数据。
密钥工作区在 home 目录（`~/.wechat-personal-active`），天然跨包共享，无需链接。
8788 端口同一时刻只容一个实例：起桌面版前先停掉 `npm run serve` 等其他服务进程。
已安装包的 `Resources/app` 是打包时副本：仓库改了 core/live/web/wxkey/bin/plugins 后，
要么 `npm run desktop:pack` 重装，要么 rsync 这些目录进 `/Applications/个人数据台.app/Contents/Resources/app/` 再重启，否则服务跑旧代码。
GUI 双击启动的 PATH 不含 shell 路径，壳会按常见安装位探测 node（也可 `WX_NODE` 显式指定）。
数据在外置卷（如 /Volumes/External）时，macOS 会拦 .app 的外置卷访问：表现为服务进程卡在
SQLite open() 不监听。给「个人数据台」授完全磁盘访问权限（或在外置卷访问弹窗点允许）后即恢复；
终端血统的进程（npm run serve）不受此限，可用作判别对照。

---

## 3. 架构

- [系统架构](architecture/system-architecture.html)：采集 → 解密 → 构建 → 索引 → 服务 → 三入口，含人工层、鉴权、审计、AI 两级供给与「只填不发」回路。每个节点带仓库源码行号证据。
- [功能架构](architecture/feature-architecture.html)：七大能力分支、33 项功能的归属分解。

两张图都是可交互的独立 HTML（可缩放、搜索、看路径），直接双击打开。

## 4. 页面能干什么

### 概览

![概览](screenshots/01-overview.png)

需要我处理的条数、未读、近 7 天我发出多少、最佳回复时段；谁在等我（按等待时长排序，超 48 小时算高优先）；我的注意力分布；关系温度（近 7 天对比前 7 天的双向消息量）；群的覆盖。

### 会话

![会话](screenshots/02-chats.png)

左栏三层筛选：**渠道**（群 / 单聊 / 公众号 / 小程序通知 / 系统 / 企业微信）、**分类**（客户群 / 同事群 / …，可自定义）、**标签**与状态。勾选多个会话可批量设分类、加标签、撤销人工分类、归档。

公众号与小程序通知是独立渠道，不塞进群分类里：

![公众号](screenshots/03-chats-official.png)

![小程序通知](screenshots/04-chats-miniapp.png)

判定规则显式可查：`gh_` 前缀 → 公众号；微信自己的服务通知号 → 小程序通知；系统号名单 → 系统；`@openim` → 企业微信；其余账号只有「几乎全是卡片」时才改判，按 `appmsg` 的 `<type>`（33/36 小程序 vs 5 图文）分流——所以偶尔转发链接的真人不会被误判成公众号。

### 消息与总结

![消息](screenshots/05-thread.png)

会话内搜消息、看图片/视频/文件（图片是微信 V2 加密容器，本项目不破它，如实标注不可用）、右栏可拉近 7 / 30 天 AI 总结。总结只发送本会话近期文本片段与你的人设风格约束。

### 通讯录

![通讯录](screenshots/06-contacts.png)

近万联系人按互动量 / 最近 / 名称排序，按关系与标签筛，批量打标。

### 需要我

![需要我](screenshots/07-needme.png)

把「需要你回」的消息分成 urging / confirm / request / question / mention，带紧急度与已等待时长。一键把草稿填进微信输入框——**不发送**。

### 回复

![回复](screenshots/08-replies.png)

按会话配置自动回复，结构参照 agent-twins：全局闸门（静默时段、最小间隔、每日上限、字数上限、必须 @我、屏蔽词）+ 按会话覆盖，缺省字段继承全局。干跑只记审计不真发；每次尝试前做发送前检查；幂等键防重复；连续失败触发熔断。聚合窗口会真把窗口内多条消息合并成一次回复。

### 本体 · 知识图谱

![图谱](screenshots/09-graph.png)

五种视图：辐射（我在中心）、分类/机构/角色聚合、力导向、网格、圆形。实体与关系筛选都带计数；活跃窗口、最少消息数、只看待我回复/置顶/已打标；联系人上限滑杆。

搜索回车定位、单击开详情、双击展开群成员、右键出菜单、拖动固定节点、悬停高亮邻居。右上可全屏、导出 PNG 与当前视图 JSON。

![节点详情](screenshots/10-graph-detail.png)

详情抽屉给属性、与我的关系强度（可解释评分）、直接关联列表（可点跳转），并直通关系编辑器。

### 本体 · 分类与标签

![分类与标签](screenshots/11-taxonomy.png)

AI 先判群分类，你可以：新增/改名/删除自定义分类；给分类填**匹配词**让它参与自动判定；按会话或批量覆盖；撤销人工分类回落到 AI。标签有独立注册表，带颜色与备注，改名即传播到所有会话与联系人（改成已存在的名字就是合并），删除会从所有对象上摘掉。

人工改动立刻可见，不用等重建。

### 设置 · 模型与 AI 后端

![模型渠道](screenshots/12-models.png)

51 个内置渠道预置，分国内官方 / 国际官方 / 聚合网关 / 本地推理 / 自建网关。选中自动填协议、Base URL、环境变量名，密钥仍你自己填。凭据用引用（系统钥匙串 / 环境变量 / 本机 0600），接口永不回传明文。可从 `/models` 发现模型，按用途（默认 / 会话总结 / 回复草稿 / 人设）路由并配回退链。

![AI 后端](screenshots/13-agent-backends.png)

**没配任何渠道、或渠道全部失败时**，AI 能力走本机已登录的智能体 CLI：默认 **qodercli**，回退 qoderclicn → Codex → Claude Code，另支持 Pi / OpenCode / DeepSeek Harness / WorkBuddy / Gemini。用它们自己的账号与额度，本项目不再存一份密钥。未登录的后端点「测试」会明确报 `Not logged in`，需要你在终端跑一次它自己的登录流程。

### 设置 · 鉴权与令牌

![鉴权](screenshots/14-auth.png)

做法对齐 GitLab / GitHub 的个人访问令牌：

- 令牌 `wxp_` + 定长随机体 + 校验和，明文**只显示一次**，服务端只存哈希
- **必须有过期时间**（默认 90 天，上限 365 天），到期即失效
- 按能力逐项授权（20 个能力，分读 / 写 / 动作 / 管理四组），令牌只能调被授权的路由
- **轮换**：发新令牌并让旧令牌进入宽限期（默认 60 分钟）
- **吊销**立即失效但保留记录供审计；「清除」才真删
- 记录最近使用时间与来源，便于发现僵尸令牌
- 登录会话按设备列出，可逐个下线或下线其他全部
- 密码策略 + 连续失败 5 次起指数锁定；Cookie HttpOnly + SameSite=Strict，写操作校验同源

其余设置页：对外服务（MCP / CLI）、日志审计、软件更新、自动回复、数据与同步、外观。

---

## 5. 命令行

```bash
node bin/wx login --token <令牌>
node bin/wx status
node bin/wx search "联调" --limit 20
node bin/wx chats --tag CBS --json
node bin/wx thread --chat <id> --limit 50
node bin/wx needme
node bin/wx insights
node bin/wx relations --kind group
node bin/wx persona
node bin/wx export --type messages --chat <id> --out ./out.csv

node bin/wx taxonomy                  # 分类与标签及用量
node bin/wx providers                 # 内置渠道目录
node bin/wx agents                    # 智能体后端与安装状态
node bin/wx agents test --id codex
node bin/wx agents config --active qoderclicn --fallback codex,claude

node bin/wx token-create --name mcp --scopes chats.read,messages.read --days 90
node bin/wx token-rotate --id <id> --grace 60
node bin/wx tokens
node bin/wx sessions                  # 需 tokens.admin
node bin/wx session-revoke --others

node bin/wx update check
node bin/wx update config --repo owner/name
```

通用：`--json` 输出原始 JSON，`--url` 覆盖服务地址。令牌存 `~/.wechat-personal/cli.json`。

---

## 6. MCP

```json
{ "mcpServers": { "wechat": {
  "url": "http://127.0.0.1:8788/mcp",
  "headers": { "Authorization": "Bearer <令牌>" } } } }
```

16 个工具：`search_messages`、`list_chats`、`get_thread`、`list_contacts`、`get_mentions`、`list_needme`、`suggest_reply`、`summarize_chat`、`get_ontology`、`get_relations`、`set_relation`、`get_insights`、`get_persona`、`recall_memory`、`add_persona_fact`、`tag_chat`。写工具需要对应能力，缺能力返回 403 并告诉你缺哪个。

---

## 7. Windows 桌面版

```powershell
# 需要 Node >= 22、Rust stable、WebView2 Runtime
powershell -ExecutionPolicy Bypass -File desktop\pack.ps1
```

产出 `dist\个人数据台-win-x64\`（exe + 随包服务代码 + 图标 + 使用说明）与同名 zip。双击 exe 即可，窗口指向 `http://127.0.0.1:8788`。

要 NSIS 安装包（装了 tauri CLI 的话）：

```powershell
cargo install tauri-cli
cd desktop; cargo tauri build
```

CI 的 `desktop` 工作流在 `windows-latest` 上真实编译并打包，产物作为 artifact 上传。

**能力边界（重要）**

| 能力 | macOS | Windows |
| --- | --- | --- |
| 控制台全部页面、MCP / CLI | ✅ | ✅ |
| 本体 / 关系 / 需要我 / 人设 / 回复草稿 | ✅ | ✅ |
| 密钥捕获与解密 | ✅ | ❌ 依赖 lldb 与微信 macOS 容器 |
| 自动填草稿（ComputerUse） | ✅ | ❌ 依赖 macOS 辅助功能与 Vision OCR |
| 演示数据 | ✅ | ✅ |

Windows 上要用自己的数据：把 macOS 上产出的 `~/.wechat-personal/private/decrypted` 拷到本机同路径，再 `node core/build.js`。非 macOS 上跑 `wxkey/wxmac.js prepare|capture|verify|decrypt|restore` 会直接给出这条边界说明，不会抛一堆找不到路径的错。

---

## 8. 数据落在哪

```
data/                          派生快照、索引、配置、审计（0600，git 忽略）
data-demo/                     虚构演示数据（按需生成，git 忽略）
~/.wechat-personal/private/    keys.json 与解密库（0600）
```

密钥与解密库永不进仓库，任何接口都不返回它们。

环境变量：`WX_DATA`（派生数据目录）、`WX_WORK`（密钥工作区）、`WX_PORT`、`WX_LIVE=0`（关后台感知）、`WX_PROJECT` / `WX_NODE`（桌面壳）。

---

## 9. 出问题怎么查

| 现象 | 先看 |
| --- | --- |
| 页面打不开 | `npm run serve` 的日志；端口是否被占 |
| 改了代码没生效 | **重启服务**——后台 worker 会拿旧代码覆盖产物 |
| 取密钥失败 | `node wxkey/wxmac.js doctor`；辅助功能权限；`restore` 回滚 |
| 图片显示不可用 | 微信 V2 加密容器，本项目不破它，如实标注 |
| 新消息没进来 | 等微信自己的 WAL checkpoint；或 `POST /api/live/check` 手动同步一轮 |
| AI 总结是本地抽取版 | 需要 `useModel`；且要有可用渠道或已登录的智能体后端 |
| 智能体报 Not logged in | 在终端跑一次该 CLI 自己的登录流程 |
| 令牌 403 | 返回体里的 `need` 字段就是缺的能力 |
| 语音不能播 | silk 格式需转码 |

自测：

```bash
node wxkey/sqlcipher4.js selftest   # 加密 → 解密 → 逐字节比对 + HMAC
node wxkey/capture.js selftest      # lldb 捕获链打本地探针，不碰微信
npm run demo:fixture                # 虚构数据构建链路
npm run screenshots                 # 对演示实例逐页截图
```