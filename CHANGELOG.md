# Changelog

All notable changes are documented here. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
versioning follows [SemVer](https://semver.org/).

## [Unreleased]

## [0.2.0] - 2026-12-27

### Added
- Chat channels: official accounts, mini-program notifications, system accounts and WeCom contacts are classified separately from group categories, with explicit rules and a channel filter.
- Taxonomy management: custom group categories with optional match words that join the AI pass, rename/merge/delete for both categories and tags, tag colours and notes, bulk categorise and reset-to-AI. Manual edits are overlaid on reads immediately.
- Personal access tokens aligned with GitLab/GitHub conventions: `wxp_` prefix plus checksum, one-time display, mandatory expiry with a 365-day cap, description, rotation with a grace period, soft revoke, last-used time and source.
- Session management: per-device list with revoke one / revoke others; password policy and exponential login lockout; same-origin check on cookie-authenticated writes.
- 51 built-in model channel presets across Chinese vendors, international vendors, aggregators, local runtimes and self-hosted gateways.
- Agent execution backends: qodercli (default), qoderclicn, Codex, Claude Code, Pi, OpenCode, DeepSeek Harness, WorkBuddy, Gemini — used when no channel is configured or all channels fail.
- CLI: `taxonomy`, `providers`, `agents`, `sessions`, `session-revoke`, `token-rotate`, and `--scopes/--desc/--days` on `token-create`.
- Plugin system: directories under `plugins/` register their own scopes (`<id>.read/write`), routes under `/api/plugin/<id>/`, MCP tools, UI tabs and a settings page with enable/disable; the kernel stays free of business objects, and every plugin write goes through the same audit log.
- CRM plugin v0.1.0 (`plugins/crm`): single-creator business pipeline — lead scan, deal board with AI progression and manual fallback, quotes, schedule and routes, receivables, case library that can link an Obsidian vault.

### Changed
- Validation errors now return HTTP 400 instead of 500.
- The separate "qoder-cli account" settings page is folded into Models & AI backends.

## [0.1.0] - 2026-12-26

### Added
- Local key capture for WeChat 4.x on macOS (clone + re-sign + lldb breakpoint), with verified rollback.
- SQLCipher 4 page decryption with HMAC verification.
- Local index, contacts, chat management: tagging, category override, archive/ignore, notes, pinning.
- Personal ontology: entities, relations, and actions derived from chat history, with manual overrides.
- Relationship strength scoring (group↔me, contact↔me) with explainable metrics.
- "Needs me" queue: classification, urgency, waiting time, and fill-into-WeChat without sending.
- Persona incubation from your own messages, self-evolution with version history, versioned prompt files.
- Redaction modes (off / light / demo) applied server-side.
- Audit log, fine-grained token scopes, password auth with session cookies.
- MCP server and CLI over the same local data.
- Auto-reply settings modeled on per-chat config with global guard inheritance, dry-run, send-check, idempotency, breaker.
- Multi-protocol model providers with credential references, model discovery, per-purpose routing and fallback.
- Release/source update channels with Ed25519 manifest verification.
- macOS desktop shell (Rust + Tauri) and `.app` packaging.
