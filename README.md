# wechat-personal

**Turn your own local WeChat desktop data into a queryable, self-evolving personal knowledge base — entirely on your machine.**

[简体中文](README.zh-CN.md)

Decrypt → model → sense in real time → draft replies. No telemetry, no upload of chat content, everything binds to `127.0.0.1`.

> **Scope.** This reads *your own* account on *your own* computer. It does not hook WeChat, does not speak the WeChat network protocol, and does not collect other people's devices. Chat history contains other people's privacy — you are responsible for how you use and share derived data.

## What it does

| Capability | Notes |
| --- | --- |
| Key capture | macOS: clone the app container, ad-hoc re-sign a copy, break on `CCKeyDerivationPBKDF` under lldb, verify per-database HMAC. Original container is read-only; rollback is verified. |
| Decryption | SQLCipher 4 page-level (4096 B/page, reserve 80 = IV 16 + HMAC-SHA512 64). |
| Data management | Messages, contacts, groups, sessions → local SQLite. Search, browse, tag, override category, archive/ignore, notes, pin, CSV export. |
| Channels | Chats are split by entry point: group / direct / **official account** / **mini-program notification** / system / WeCom. Rules are explicit (`gh_` prefix, WeChat's own service-notification ids, and `appmsg` type 33/36 vs 5 for card-only accounts). |
| Taxonomy | AI classifies groups first; you can add/rename/delete categories, give them match words so they join the automatic pass, and override per chat or in bulk. Tags have their own registry with colours, notes, rename/merge and delete that propagate everywhere. Manual edits show up immediately, no rebuild needed. |
| Personal ontology | `me / person / group / org / project` with relations **and actions** derived from chat history. Rules are explicit and overridable. |
| Knowledge graph | AntV G6: radial / force / grid / circular / category-clustered views, type & relation filters, activity window, neighbourhood focus (1–3 hops), search-to-locate, drag-to-pin, expand group members, minimap, context menu, PNG / JSON export. |
| Relationship strength | Explainable scoring for group↔me and contact↔me: participation, two-way balance, reply latency, shared groups, freshness. Manual labels override. |
| Needs me | Classifies what needs your reply (urge / confirm / request / question / mention), with urgency and waiting time. One click fills the draft into WeChat — **it does not send**. |
| Persona | Incubates your writing style and fact memory from your own messages; self-evolves with version history; editable `IDENTITY.md` / `SOUL.md` / `MEMORY.md` with version switching. |
| Redaction | `off / light / demo`, applied server-side so exports and screenshots are safe too. Sending is blocked while redaction is on. |
| Auth & audit | Local password (policy + exponential lockout on repeated failures) and session cookies (HttpOnly, SameSite=Strict, per-device list and revoke). MCP/CLI use personal access tokens: `wxp_` prefix + checksum, shown once, **mandatory expiry** (90 d default, 365 d cap), per-capability scopes, rotation with a grace period, revoke that keeps the audit record, last-used time and source. Same-origin check on cookie writes. Every write and sensitive read is audited. |
| Auto-reply settings | Per-chat config with global guard inheritance, dry-run, send-check before each attempt, idempotency keys, failure breaker. |
| Model providers | 51 built-in channel presets (Chinese and international vendors, aggregators, local runtimes, self-hosted gateways). Multi-protocol (OpenAI Completions / Responses, Anthropic Messages, Ollama), credential references (keychain / env / local), model discovery, per-purpose routing and fallback. |
| Agent fallback | With no channel configured — or when every channel fails — AI features run through a locally signed-in agent CLI: **qodercli (default)**, qoderclicn, Codex, Claude Code, Pi, OpenCode, DeepSeek Harness, WorkBuddy, Gemini. Uses their own accounts and quota; this project stores no extra key. |
| Plugins | Scenario capabilities are plugins, not kernel objects: a directory under `plugins/` gets its own scopes (`<id>.read/write`), routes under `/api/plugin/<id>/`, MCP tools, UI tabs and a settings management page — same tokens, same audit log. |
| CRM (plugin) | The worked example: a single-creator business pipeline — lead scan, deal board with AI progression, quotes, schedule and routes, receivables, case library that can link an Obsidian vault. |
| Interfaces | Web console, MCP server, CLI — same data, same tokens. |
| Desktop | Rust + Tauri shell; spawns the local service and reaps it on exit. |

## Demo video, screenshots & usage

**[67-second feature demo](docs/demo.mp4)** — every frame uses a **synthetic demo dataset** (`npm run demo`), so no real accounts or conversations appear. No background music, sound effects only; the source Remotion project is in [`video/`](video/README.md).

| | |
| --- | --- |
| ![Overview](docs/screenshots/01-overview.png) | ![Graph](docs/screenshots/09-graph.png) |
| ![Channels](docs/screenshots/03-chats-official.png) | ![Models](docs/screenshots/12-models.png) |

Full walkthrough: [docs/USAGE.md](docs/USAGE.md) (Chinese). Architecture diagrams (interactive HTML, every node cites repository source lines): [system architecture](docs/architecture/system-architecture.html) · [feature architecture](docs/architecture/feature-architecture.html).

## Quick start

Requirements: macOS 13+, Node >= 22, Xcode Command Line Tools, WeChat desktop 4.x.

Just want to look around without touching your WeChat:

```bash
npm run demo        # synthetic data on http://127.0.0.1:8790
```

```bash
# 0. Environment check (read-only)
node wxkey/wxmac.js doctor

# 1. Capture keys — quits WeChat, clones the container, runs a re-signed copy
node wxkey/wxmac.js prepare
node wxkey/wxmac.js capture        # may ask you to scan a QR once
node wxkey/wxmac.js verify
node wxkey/wxmac.js restore --relaunch

# 2. Decrypt and build
node wxkey/wxmac.js decrypt
node core/build.js

# 3. Run
node live/server.js                # http://127.0.0.1:8788
```

The web console walks you through the same steps on first run. Any failure can be rolled back with `node wxkey/wxmac.js restore`.

### Desktop app

```bash
npm run desktop:dev     # cargo run
npm run desktop:pack    # macOS: dist/*.app (release binary + Info.plist + icns + ad-hoc signature + bundled service code)
```

Windows:

```powershell
powershell -ExecutionPolicy Bypass -File desktop\pack.ps1   # portable folder + zip
```

Key capture and ComputerUse draft filling are **macOS-only** (lldb + Accessibility + Vision OCR). On Windows the console, MCP/CLI, ontology, needs-me, persona and reply drafts all work; import decrypted output produced on macOS. See [docs/USAGE.md](docs/USAGE.md) §6.

### CLI

```bash
node bin/wx login --token <token>
node bin/wx insights
node bin/wx needme
node bin/wx search "keyword" --limit 20
node bin/wx chats --tag <tag> --json
node bin/wx persona
node bin/wx export --type messages --chat <id> --out ./out.csv
node bin/wx taxonomy                  # categories and tags with usage
node bin/wx providers                 # built-in channel catalog
node bin/wx agents                    # agent backends and install state
node bin/wx token-create --name mcp --scopes chats.read,messages.read --days 90
node bin/wx token-rotate --id <id> --grace 60
node bin/wx sessions                  # active logins (needs tokens.admin)
```

### MCP

```json
{ "mcpServers": { "wechat": {
  "url": "http://127.0.0.1:8788/mcp",
  "headers": { "Authorization": "Bearer <token>" } } } }
```

Tools: `search_messages`, `list_chats`, `get_thread`, `list_contacts`, `get_mentions`, `list_needme`,
`suggest_reply`, `summarize_chat`, `get_ontology`, `get_relations`, `set_relation`,
`get_insights`, `get_persona`, `recall_memory`, `add_persona_fact`, `tag_chat`.
Write tools require the matching scope.

## Updates

Two channels, both requiring explicit confirmation before anything is replaced:

- **release** — reads `release-manifest.json` from GitHub Releases, verifies an **Ed25519** signature and per-asset SHA-256, stages the download, then waits for you to confirm.
- **source** — `git pull --ff-only` on a clean working tree, then rebuild.

Configure in Settings → Update, `data/update.json`, or `node bin/wx update config --repo owner/name`. Without a configured public key, installation is refused.

Maintainers sign a release with:

```bash
node tools/sign-release.js keygen --out ~/.wechat-personal/release-key.json   # private key, never commit
node tools/sign-release.js sign --version 0.2.0 --key ~/.wechat-personal/release-key.json \
  --assets out/*.zip --out out/release-manifest.json
```

Upload `release-manifest.json` alongside the assets on the GitHub Release, and give users the printed public key. The `release` workflow does this automatically when the `RELEASE_SIGNING_KEY` repository secret holds the key file contents.

## Data locations

```
data/                          derived snapshots, index, config, audit (0600, git-ignored)
~/.wechat-personal/private/    keys.json and decrypted databases (0600)
```

Keys and decrypted databases never enter the repository and are never returned by any API.

## Known limitations

- **Images**: WeChat 4.x stores them in an encrypted `V2` container. This project does not break it and does not fetch from CDNs; such items are labelled unavailable. Video thumbnails, downloaded videos and files do work.
- **Voice**: silk format needs transcoding before browser playback.
- **Freshness**: new messages appear after WeChat's own WAL checkpoint. The pipeline itself takes ~2 s per round.
- **Key capture** needs Accessibility permission for the process running the service.

## Self-tests

```bash
node wxkey/sqlcipher4.js selftest   # encrypt → decrypt → byte-compare + HMAC
node wxkey/capture.js selftest      # lldb capture chain against a local probe (never touches WeChat)
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). The four ground rules: local-first, never fake a result, human-in-the-loop for outbound actions, read-back verification.

## Third-party code

No runtime npm dependencies. AntV G6 (MIT) is vendored for graph rendering — see [THIRD_PARTY.md](THIRD_PARTY.md).

## License

[MIT](LICENSE)
