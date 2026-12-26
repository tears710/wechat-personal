# Security Policy

## Scope and design constraints

This tool reads **your own** local WeChat desktop data on **your own** machine.

- Everything binds to `127.0.0.1`. There is no telemetry and no outbound upload of chat content.
- Database keys and decrypted copies live in `~/.wechat-personal/private` with `0600` permissions and are never committed.
- Model calls are opt-in. When enabled, only the selected conversation片段 and your persona style constraint are sent to the provider you configured.
- Auto-reply is off by default. `confirm` mode requires a human click; `auto` mode only touches allow-listed chats. Redaction mode blocks sending entirely.
- Update manifests must pass Ed25519 verification before anything is installed.

## Reporting a vulnerability

Please **do not** open a public issue for security problems.

Use GitHub's private vulnerability reporting on this repository (Security → Report a vulnerability),
or contact the maintainer through the profile on GitHub.

Include: affected version, reproduction steps, and impact. We aim to acknowledge within 7 days.

## Known limitations

- WeChat 4.x stores images in an encrypted `V2` container. This project does **not** attempt to break it and does not fetch images from remote CDNs. Such items are labelled as unavailable.
- The macOS key-capture step re-signs a **clone** of the app and runs it against a **cloned** container. The original container is only read. See `wxkey/wxmac.js` for the rollback guarantees.
