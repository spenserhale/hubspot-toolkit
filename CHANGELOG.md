# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.3.0] - 2026-12-02

### Changed

- **Breaking:** `.env` is read only from the working folder. A `.env` in a parent folder is no longer read: run from the folder that holds it, export the variables, or move the token to the OS keychain with `hubspot auth set hubspot`.
- **Breaking:** the standalone binary no longer lets Bun load `.env` files. The toolkit still reads the `HUBSPOT_*` keys from `./.env` itself. Other variables there, such as `HTTPS_PROXY`, and other files such as `.env.local` no longer affect the binary; export them instead.
- **Breaking (SDK):** `loadConfig()` and `resolveConfig()` throw `HubspotConfigError` when the `HUBSPOT_BASE_URL` they would use comes from `./.env` but the token does not. Delete it from `.env` and unset any exported copy to use the default host, move it to an exported variable, pass a `baseUrl` override, or put the token in the same `.env`. `loadConfigState()` and `resolveConfigState()` don't throw; they set `endpointConflict`.
- `--help`, error hints and docs recommend the OS keychain first, then `./.env`, then exported variables. Which source wins is unchanged: process env, then `./.env`, then the keychain.

### Added

- SDK: the `EndpointConflict` type, `ConfigState.endpointConflict`, and `endpoint_error` in `redactedConfig()` output (shown by `hubspot config show` and `hubspot_config_status`).
- SDK: the `envFileAutoloaded` option. Pass `false` when nothing copies `./.env` into `process.env`, so exported values are used as given even when they equal the file's. The standalone binary does this.

### Security

- Standalone binaries no longer load `bunfig.toml` from the directory they run in. A `preload` entry there could run code.
- `HUBSPOT_BASE_URL` from `./.env` is used only when `HUBSPOT_ACCESS_TOKEN` comes from the same file. Otherwise every command that calls the API exits 3 before sending anything. A `.env` you didn't write can no longer send a token from the keychain or your environment to another server.
- Standalone binaries no longer load `.env` files through Bun, so a `.env` can't change their proxy or TLS settings.

## [0.2.0] - 2026-11-10

### Added

- OS keychain credential storage via `Bun.secrets` (macOS Keychain, Linux libsecret, Windows Credential Manager). `HUBSPOT_ACCESS_TOKEN` is stored under service `hubspot-toolkit` and found by both the CLI and the MCP server with no `.env` file and no MCP `env` block.
- `hubspot auth set|list|delete|migrate`. `auth set` reads the token from a hidden prompt or `--stdin`, never from argv. `auth migrate` copies `.env` tokens into the keychain and lists the files to clean up without editing them.
- `hubspot config show`: resolved config with secrets redacted, per-setting sources, and keychain status.
- MCP tool `hubspot_config_status` (read-only): whether the token is configured, its source, and the keychain status. No MCP tool writes or deletes secrets.
- SDK: `loadConfig()`, `loadConfigState()`, `resolveConfigState()`, `redactedConfig()`, `SecretStore`, `bunSecretStore()`, `readKeychainValues()`, `CREDENTIAL_KEYS`, and `HubspotConfigError`.
- `HUBSPOT_KEYCHAIN=0` skips the keychain lookup.
- Docs: configuration guide, security guide, and decision record 0001.

### Changed

- Credential precedence is now override > process env > nearest `.env` > OS keychain > default. The SDK reads `.env` files itself, walking up from the current directory.
- Every CLI command and MCP tool resolves config with `await loadConfig()` on each call. A missing token exits 3 (CLI) or returns a tool error (MCP) with a hint to run `hubspot auth set hubspot`.
- `resolveConfig()` throws `HubspotConfigError` (a `HubspotError`) instead of a plain `Error`, and returns source metadata alongside `accessToken` and `baseUrl`.
- `HubspotValidationError` accepts an optional `hint`, printed by the CLI.

[Unreleased]: https://github.com/spenserhale/hubspot-toolkit/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/spenserhale/hubspot-toolkit/releases/tag/v0.3.0
[0.2.0]: https://github.com/spenserhale/hubspot-toolkit/releases/tag/v0.2.0
