# Contributing

## Ground rules

1. **Local-first.** No feature may upload chat content, keys, or derived personal data off the machine.
2. **Never fake a result.** If something cannot be read, decrypted, or verified, report the reason. Do not render a placeholder that looks like real data.
3. **Human-in-the-loop for outbound actions.** Sending a message must stay behind an explicit gate.
4. **Read-back verification.** A write is not done until it has been read back and confirmed.

## Development

```bash
node wxkey/sqlcipher4.js selftest   # page format + HMAC round trip
node wxkey/capture.js selftest      # lldb capture chain against a local probe
node core/inspect.js --sample       # dump decrypted schema
node live/server.js                 # http://127.0.0.1:8788
```

No build step for the web UI: plain ES2020, no bundler, no runtime dependencies.
Node >= 22 (uses `node:sqlite` and `zlib.zstdDecompressSync`).

## Commit style

`feat: …`, `fix: …`, `docs: …`, `refactor: …`. Explain *why* in the body when it is not obvious.

## Adding a model provider protocol

Add an entry to `PROTOCOLS` in `core/models.js`, then implement request building in `buildRequest`
and response extraction in `extractText`. One provider speaks one protocol.
