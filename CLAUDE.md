# CLAUDE.md

## Before Editing

- Check `git status --short`. Preserve staged and unstaged work and limit edits to the task.
- For architecture, entry points, or execution flows, start with [Code Navigation](docs/agent-code-guide.md) and follow the relevant links in [Docs](docs/README.md). For a small, localized change, read the implementation and tests directly.
- Use current code and tests for behavior, [package.json](package.json) for scripts and the pnpm version, and a Node.js version with `node:sqlite` support.

## Architecture and Configuration

- Lot Agent is a single-user workspace. Browser and Electron share `packages/web`. The Hono backend in `packages/server` initializes the local user, opens SQLite, and runs the local task queue. Only one backend may use a data directory at a time.
- Define storage and queue interfaces in `packages/core`. Keep implementations and `node:sqlite` in server. Add migrations under [db/migrations](packages/server/src/db/migrations/) and register them in [index.ts](packages/server/src/db/migrations/index.ts). Keep historical migrations unchanged and write transactions short and free of network calls.
- Use [Model Settings](docs/model-settings.md) for LLM, image, and video providers. Defaults live in [server config](packages/server/src/config.ts) and [generation config](packages/server/src/generation/config.ts). See [.env.example](.env.example) for source runs and [deploy/.env.example](deploy/.env.example) for Compose. Packaged desktop runs independently of the development `.env`.
- Keep built-in skill instructions in [skills/](skills/). The general assistant handles documents, PPT, and contract comparison. The server controls tool permissions.

## Development and Safety

- Use pnpm, 2-space indentation, and `.js` extensions in TypeScript ESM imports. Keep new or changed JS/TS lines within 160 code characters, excluding string contents.
- Use existing CSS variables for colors. Check light and dark themes and maintain Chinese, English, and Indonesian copy.
- Tools that wait for a user reply must set `endsTurn: true`. Keep streamed events, saved messages, and reloaded UI cards consistent.
- Enforce ownership, tool allowlists, and input schemas on the server. Scope credentials, usage accounting, and memory to the user and request. Preserve SSRF checks, file sandboxing, and cancellation.
- Keep desktop services on loopback and preserve IPC and approval checks. Only authorized Electron sessions may access local tools. Browser sessions must never inherit that access.
- Check saved receipts and provider task IDs before resuming work. For `unknown_outcome` writes, require [verification](docs/react-runtime.md) before retrying.
- Keep secrets and local data out of Git. Never return stored credentials to clients or log them. Keep debug logging disabled in production.

## Validation and Delivery

- For code changes, run `pnpm typecheck` (core, server, web, including tests) and `pnpm check:line-width` (changes since `HEAD`). For desktop changes also run `pnpm exec tsc --noEmit -p packages/desktop`. Resolve type errors even when the build passes.
- Run relevant tests, builds, and [UI checks](docs/agent-code-guide.md#本地验证). Use `pnpm test` and `pnpm build` for the full workspace. Report actual results and any checks skipped.
- Keep [Code Navigation](docs/agent-code-guide.md) current when architecture or entry points change. Update affected guides and the tracked [docs index](docs/README.md) as needed. For documentation-only changes, verify content, paths, and links.
- Keep `AGENTS.md` and `CLAUDE.md` identical apart from their titles.
