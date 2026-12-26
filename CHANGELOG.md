# Changelog

All notable changes are documented here. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
versioning follows [SemVer](https://semver.org/).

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
