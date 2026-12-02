---
title: "0002: Read .env from the working folder only, and let it redirect only its own credentials"
description: "The SDK no longer searches parent folders for .env, and HUBSPOT_BASE_URL from .env applies only to a token from the same file."
status: accepted
date: 2026-12-01
decision-makers: "Spenser Hale"
---

## Context

[Decision record 0001](./0001-os-keychain-credential-store.md) resolved each setting on its own: override, then process environment, then the nearest `.env` (searching from the working folder up to the filesystem root), then the OS keychain, then the default.

That let a `.env` supply `HUBSPOT_BASE_URL` without supplying the token. The client sends whichever token it resolved to that URL. So a `.env` in a folder the user doesn't control, or in any folder above it, could send a token from the keychain, the environment or another `.env` to a different server. The keychain makes this more likely, because the token is then available in every folder.

The standalone binary also let Bun load the working folder's `.env` files into its environment before the toolkit started. That covered variables the toolkit never reads, such as proxy and TLS settings.

## Decision

- **Where the token should live**, in order of preference: the OS keychain (`hubspot auth set`), a `.env` in the working folder, exported variables. Docs, `--help` and errors recommend them in that order.
- **Which source wins is unchanged:** override > process environment > `./.env` > keychain > default.
- **Only the working folder's `.env` is read**, and only the `HUBSPOT_*` keys the toolkit uses. Parent folders are not searched, and the file is never copied into `process.env`.
- **A `.env` may only choose the destination for credentials it supplies itself.** `HUBSPOT_BASE_URL` from `./.env` is used only when `HUBSPOT_ACCESS_TOKEN` comes from the same file. Otherwise the config is refused with exit code 3 before any request. It does not fall back to the default host, because a user who pointed the tool at a sandbox must not end up writing to production. A value from the environment or an explicit override is used as given.
- **`bun run` is handled on a best-effort basis.** Bun copies the working folder's `.env` into `process.env` before the toolkit runs, so a value there that equals the file's value counts as coming from the file. The standalone binary is built with `--no-compile-autoload-dotenv` and `--no-compile-autoload-bunfig`, so it sees only exported variables and uses them as given, even one that equals the file's value. SDK callers opt into that with `envFileAutoloaded: false`.

## Options considered

1. **Allow only HubSpot hosts.** This blocks the redirect from every source. It also rules out a mock, proxy or other host chosen on purpose, and doesn't carry over to sibling toolkits whose hosts are customer-specific.
2. **Ignore `HUBSPOT_BASE_URL` in `.env`.** This breaks a `.env` that legitimately holds both a token and a host. Under `bun run`, the SDK also can't tell a file value from an exported one.
3. **Tie the endpoint to the credential's source (chosen).** This keeps per-project `.env` files that hold both, and refuses only the combination that would redirect a token the file doesn't hold.

## Consequences

- **Breaking:** a `.env` in a parent folder is no longer read. Run from the folder that holds it, export the variables, or use the keychain.
- **Breaking:** the binary no longer applies other variables from `.env`, such as `HTTPS_PROXY`, or files such as `.env.local`. Export them instead.
- After `hubspot auth migrate`, a `HUBSPOT_BASE_URL` left in the same `.env` is refused. Delete it, and export it instead if it's still needed.
- A `.env` can still supply its own token. That can't leak the user's token, but commands run in that folder act on the account that token belongs to.
- Source runs (`bun run`, including the documented MCP server command) still let Bun read `bunfig.toml` and `.env` files from the working folder, so they depend on that folder being trusted.
