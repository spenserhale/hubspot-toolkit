---
title: Security
description: How hubspot-toolkit handles the HubSpot access token.
---

A HubSpot private app access token can read and change every CRM record its scopes allow. The toolkit treats it as a secret everywhere:

- **Never in argv.** `hubspot auth set` reads the token from a hidden TTY prompt or from stdin with an explicit `--stdin`. No command accepts it as an argument or flag value, so it never reaches shell history or `ps`.
- **No plaintext persistence.** The persistent store is the OS keychain (`Bun.secrets`, service `hubspot-toolkit`). There is no plaintext fallback file. `auth migrate` copies `.env` values into the keychain and tells you which files still hold them; it does not edit files.
- **Never printed.** `auth list`, `config show` and the MCP `hubspot_config_status` tool report only `set`/`missing` and the source name. Tests assert that serialized output does not contain the value.
- **No MCP write tools for secrets.** The MCP server only reads credentials. Storing, rotating and deleting the token happens through the CLI in a terminal you control.
- **Explicit sources win.** Process env and `./.env` outrank the keychain, and the keychain is only read for keys they did not supply, so `op run` and CI never trigger a keychain prompt.
- **Only the working folder's `.env`.** Parent folders are never searched, and only the `HUBSPOT_*` keys are read from the file.
- **A `.env` can't redirect a token it doesn't hold.** `HUBSPOT_BASE_URL` from `./.env` is used only when the token comes from the same file. Otherwise commands that call the API stop with exit `3` (MCP tools return an error) before sending anything.
- **The standalone binary ignores Bun's per-folder config.** It is built so Bun loads neither `bunfig.toml` nor `.env` files from the working folder. Before a release uploads the binaries, a check runs the Linux binary in a folder holding both and fails if either takes effect. Running from source with `bun run` does load them, so run from source only in folders you trust.
- **Tests never touch the real keychain.** Unit tests inject an in-memory `SecretStore`. Every spawned CLI or MCP process in tests runs with `HUBSPOT_KEYCHAIN=0`.
- **Limits.** The keychain protects the token at rest. Any code already running as your user can still ask the keychain for it (subject to the macOS access dialog).
