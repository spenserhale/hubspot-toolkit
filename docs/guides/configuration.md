---
title: Configuration
description: How hubspot-toolkit finds HUBSPOT_ACCESS_TOKEN and other settings, and how to keep the token in the OS keychain.
---

## Settings

| Env var | Purpose | Default |
|---|---|---|
| `HUBSPOT_ACCESS_TOKEN` | HubSpot private app access token (secret) | none; required |
| `HUBSPOT_BASE_URL` | API base URL | `https://api.hubapi.com` |
| `HUBSPOT_KEYCHAIN` | `0`, `false`, `no` or `off` skips the OS keychain | keychain on |

## Where to keep the token

In order of preference:

1. **The OS keychain:** `hubspot auth set hubspot` (see [OS keychain setup](#os-keychain-setup)). One entry per machine, outside every project folder.
2. **A `.env` file in the working folder:** the folder you run `hubspot` in, or for the MCP server, the folder the MCP host starts it in. Parent folders are not searched.
3. **Exported variables:** a shell profile, `op run`, CI secrets, or an MCP host `env` block.

## Which source wins

When more than one source has a value, the first one in this list wins:

```
explicit override (SDK caller) > process env > ./.env > OS keychain (credentials only) > default
```

- **Process env** includes `op run`, CI secrets and an MCP host `env` block.
- **`./.env`**: only the `.env` in the working folder, and only the `HUBSPOT_*` keys in the table above. A `.env` in a parent folder is not read: run from the folder that holds it, export the variables, or move the token to the keychain. The toolkit never copies the file into `process.env`.
- **OS keychain**: service `hubspot-toolkit`, entry `HUBSPOT_ACCESS_TOKEN`, read through `Bun.secrets` (macOS Keychain, Linux libsecret, Windows Credential Manager). It is only consulted when nothing above supplied the token, so an explicit token never causes a keychain prompt.

This toolkit has no user config file, so there is no tier between the keychain and the default.

`hubspot config show` prints each setting's winning source and the keychain status (`ok`, `disabled`, `unavailable`) without values, plus `endpoint_error` when a base URL from `.env` is refused (next section). The MCP tool `hubspot_config_status` returns the same data.

## `HUBSPOT_BASE_URL` in `.env`

A `.env` file may only choose where credentials it supplies itself are sent. `HUBSPOT_BASE_URL` from `./.env` is used only when `HUBSPOT_ACCESS_TOKEN` comes from the same file.

If the token comes from the keychain, the environment or an SDK override instead, every command that calls the API exits `3` (MCP tools return an error) before sending anything. `config show` and the `auth` commands still run, and `config show` reports the reason as `endpoint_error`. The error names the setting, the file and where the token came from, never its value. To proceed, do one of these:

- to use `https://api.hubapi.com`, delete `HUBSPOT_BASE_URL` from the file, and unset it if it's also exported;
- move it from the file to an exported variable (delete the line and export it);
- put `HUBSPOT_ACCESS_TOKEN` in the same `.env`. If the token is also exported, unset it, because exported values win.

An exported `HUBSPOT_BASE_URL`, or a `baseUrl` override passed to the SDK, wins over the file and is used as given. One exception applies when running from source with `bun run`: Bun copies `./.env` into the environment first, so an exported value equal to the one in the file can't be told apart from that copy and still counts as the file's. That is why the steps above say to delete the line when you export it, and to unset the export as well to get the default host. The standalone binary has no such copy, so it always uses an exported value as given.

## What the standalone binary loads

The `hubspot` binary from `install.sh` reads the `HUBSPOT_*` keys from `./.env` itself, and nothing else from the working folder. It doesn't load `bunfig.toml`, and Bun doesn't load any `.env` file into its environment. Other variables you keep in `.env`, such as `HTTPS_PROXY`, and other files such as `.env.local`, don't affect the binary. Export them instead.

Running from source with `bun run`, which includes the MCP server setup below, is different. Bun reads `bunfig.toml` and loads `.env`, `.env.local` and similar files from the working folder before the toolkit starts. The toolkit counts a value that matches `./.env` as coming from that file. Even so, run from source only in folders you trust. SDK callers whose runtime never copies `./.env` into `process.env` can pass `envFileAutoloaded: false` to `loadConfig()` to get the binary's behaviour.

## OS keychain setup

Interactive (hidden prompt; the label goes to stderr):

```bash
hubspot auth set hubspot
```

Non-interactive. The value is read from stdin only with `--stdin`, and never from an argument, so it stays out of shell history and `ps`:

```bash
pbpaste | hubspot auth set hubspot --stdin
op read 'op://Private/HubSpot/access-token' | hubspot auth set hubspot --stdin
```

Without a terminal and without `--stdin`, `auth set` exits `2` with a hint instead of waiting on stdin. From a source checkout, use `bun run dev:cli -- auth ...` in place of `hubspot auth ...`.

## Commands

| Command | What it does |
|---|---|
| `hubspot auth set hubspot [--key HUBSPOT_ACCESS_TOKEN] [--stdin] [--dry-run]` | Store the token. Output lists `stored` / `would_store` per key, plus `shadowed_by: env` or `envfile:<path>` when a higher-precedence source still overrides it. |
| `hubspot auth list` | Every credential key with its keychain state (`set`, `missing`, `unknown` when the keychain is unavailable) and active source. Never prints values. `--csv` and `--text` renderers are available. |
| `hubspot auth delete hubspot --yes [--key] [--dry-run]` | Remove the entry. Refuses without `--yes` (exit 2). Reports `deleted` or `not_found`. |
| `hubspot auth migrate [--dry-run] [--overwrite]` | Copy keys whose active source is `./.env` into the keychain. |
| `hubspot config show` | Resolved config with secrets redacted and the keychain status. |

All `auth` commands accept `--toon` (default), `--json`, `--csv` and `--text`. Exit codes follow the CLI conventions: `2` validation, `3` config (including a missing token or an unreadable keychain on `set`/`delete`).

## Migrating from `.env`

```bash
hubspot auth migrate --dry-run     # see what would move
hubspot auth migrate               # store it; prints clean_up: the files that still hold the token
```

`migrate` skips keys already in the keychain unless `--overwrite`, and leaves process-env keys (`op run`, CI) alone. It never edits files. Delete the `HUBSPOT_ACCESS_TOKEN=` line from each `clean_up` file yourself: a `.env` value keeps overriding the keychain until you do. If that file also sets `HUBSPOT_BASE_URL`, delete that line too, and export it instead if you still need it: once the token comes from the keychain, a base URL from `.env` is refused.

## MCP setup

Recommended: store the token with `hubspot auth set hubspot`, then configure the host with no `env` block:

```json
{ "mcpServers": { "hubspot": { "command": "bun", "args": ["run", "/abs/path/hubspot-toolkit/packages/mcp/src/index.ts"] } } }
```

The server reads the keychain on each tool call, so a rotated token applies without restarting the host. An `env` block still works and wins over the keychain. The server reads `.env` only from the folder the host starts it in.

## Caveats

- **macOS access dialog.** The binary that created an entry reads it silently. Another binary (Bun after an upgrade, the `hubspot` standalone binary from `install.sh`, a GUI MCP host launching Bun) can trigger "wants to use your confidential information". Choose **Always Allow**. Entries are visible in Keychain Access.app, and `security find-generic-password -s hubspot-toolkit -a HUBSPOT_ACCESS_TOKEN` finds them.
- **Linux needs a Secret Service daemon** (GNOME Keyring or KWallet). Headless boxes and CI usually have none: the keychain reports `unavailable` and env tokens keep working. Set `HUBSPOT_KEYCHAIN=0` there to skip the lookup.
- **Bun only.** The lookup uses `globalThis.Bun.secrets`. The `node packages/cli/dist/bin.js` build and SDK consumers running on Node get `keychain.status: "unavailable"` and must supply the token through env or an override.
- **At rest, not at runtime.** The keychain keeps the token off disk in plaintext. It does not protect against code already running as your user.
