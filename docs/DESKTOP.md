# Brutal desktop isolation and acceptance

Brutal uses the same local app identity and bridge discovery as the earlier Open Pen builds, so the installed app can access existing preferences, recovery data and credentials. The macOS beta runs as `Brutal.app`.

The identity table describes the current app. The executed checks below record the October 29, 2026 configuration and provider-callback work.

## Identity

| Surface                              | Fork setting                                         |
| ------------------------------------ | ---------------------------------------------------- |
| Product/window/PWA name              | Brutal                                               |
| Tauri bundle identifier              | `dev.jpoindexter.openpen`                            |
| Native test bundle identifier        | `dev.jpoindexter.openpen.native-test`                |
| OS link scheme                       | `brutal://` (legacy `openpen://` links also open)    |
| Keychain service                     | `dev.jpoindexter.openpen.credentials`                |
| MCP default HTTP port                | `7610`                                               |
| macOS MCP discovery/socket directory | `~/Library/Application Support/Open Pen/`            |
| Windows MCP directory                | `%LOCALAPPDATA%\Open Pen\`                           |
| Linux MCP directory                  | `$XDG_RUNTIME_DIR/openpen/`, otherwise `~/.openpen/` |

The app passes its computed discovery and socket paths explicitly to the MCP process. On Linux, app-managed MCP uses the home-directory fallback. `OPENPENCIL_MCP_DISCOVERY_PATH`, `OPENPENCIL_MCP_SOCKET`, and `PORT` remain supported overrides. A separately installed upstream MCP client must receive the fork discovery path to connect to this fork. Installing the fork globally under upstream executable names can replace those executables; use a local build/path when co-installing.

Internal `@open-pencil/*` package imports, Rust crate and development binary names remain compatible. The editor handles document-chat node references in the active document. Cloud, collaboration and generated Storybook links use the fork OS scheme. Existing MIT licensing, upstream authorship and attribution are retained.

No original app files or keychain entries were migrated or modified. The native capability file retains existing sensitive-file deny rules, adds the fork discovery files to those denies, and permits read access only to the fork discovery locations.

## macOS beta

Build the Apple-silicon candidate with `bun run build:macos-beta`. The local Tauri configuration uses ad hoc signing. A distribution candidate uses Developer ID signing and Apple notarization, with the ticket stapled to `Brutal.app`. The beta ZIP includes the app and its license notices. See [Tauri macOS signing](https://v2.tauri.app/distribute/sign/macos/).

Verify the ZIP checksum and Gatekeeper assessment after extraction. Use a clean macOS login for launch, editing, Save and reopen, recovery, and the bundled MCP bridge. Keep the previous trusted app available for rollback. The shared bundle identity carries preferences and credentials forward, so close the previous app before opening Brutal.

Publish the signed ZIP and `SHA256SUMS.txt` as a prerelease at
[`brutal-sh/brutal`](https://github.com/brutal-sh/brutal/releases).
Verify the uploaded ZIP's SHA-256 against the candidate before publishing, then download
it from the public release and check the digest again. Link the approved release from
[Brutal Help](https://brutal.sh/help/getting-started/#download).

## Updates

Use [GitHub Releases](https://github.com/brutal-sh/brutal/releases) for manual Apple-silicon prereleases. Download the signed `macOS-arm64.zip` and follow the release notes.

**Brutal → Check for Updates…** checks the [Brutal update feed](https://brutal.sh/download/mac-updater.json), opens the matching release notes, and installs builds published to that feed. The feed and website download may offer an older build while a manual prerelease is available on GitHub.

### Organization Code Signing

THEFT Studio is Brutal’s publisher. For organization signing, Apple must verify the registered
legal entity and issue a Developer ID Application certificate for that team. Compare the old and
new Team IDs, then test an in-place update, the resulting publisher identity, and access to saved
credentials before distributing a newly signed build.

[Apple Developer membership changes](https://developer.apple.com/help/account/membership/updating-your-account-information)
· [Developer ID certificates](https://developer.apple.com/help/account/certificates/create-developer-id-certificates/)

### Release a Mac beta update

1. Advance the version in `desktop/tauri.macos-beta.json` and build with `bun run build:macos-beta`.
2. Developer ID-sign and notarize the app. Staple and validate the ticket before assembling both the manual ZIP and the updater archive.
3. Archive the stapled `Brutal.app` with `bsdtar --no-mac-metadata -czf "Brutal-$version-macOS-arm64.app.tar.gz" -C "$bundle_directory" Brutal.app`. Check that every archive entry lives inside `Brutal.app` and that the extracted app still passes stapler validation.
4. Sign that archive with the Brutal updater key using `bun run tauri signer sign --app-version "$version" "$archive"`. Set `TAURI_SIGNING_PRIVATE_KEY_PATH` to the encrypted key and supply its password through `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` only for the signing command.
5. Put `release-notes.md`, the archive, and its `.sig` in the release directory. Run `bun tools/release/release-packages/src/native/brutal-beta-manifest.ts "$release_directory"` from the repo root to produce `latest.json`.
6. Test checking, opening Full release notes, installing and restarting from an older updater-enabled build in a disposable location. Publish the ZIP, archive, signature, manifest, and checksums on the [Brutal source repository](https://github.com/brutal-sh/brutal/releases).
7. Verify the public archive and checksum, then deploy `latest.json` at `/download/mac-updater.json` with the website’s download links for the same release. The deployment lets the feed and download links change together.

The encrypted updater key is managed outside the checkout. On the release Mac its password is stored in the
`sh.brutal.release.updater` Keychain item. The app contains the public key and requires the signature to name
the advertised app version. Preserve recoverable custody of the private key and password before changing release machines.
[Tauri updater signing requirements](https://v2.tauri.app/plugin/updater/#signing-updates)

### Usage stats in Brutal beta builds

The Beta 18 build includes the opt-in question and uses Brutal’s Cloudflare receiver by default.
Sharing begins after consent and can be switched off in **Settings → Privacy**.
Set `VITE_BRUTAL_USAGE_STATS_ORIGIN` to an empty value for a build with usage stats disabled.
Keep the website’s usage endpoint in each Vercel deployment. Before promotion, verify that a
request to `https://brutal.sh/usage-stats/ingest.json` reaches the Brutal receiver.
See the [receiver runbook](../packages/feedback/README.md#brutal-usage-stats) and
[public disclosure](https://brutal.sh/help/privacy/#what-is-sent).

### Brutal-hosted Cloud

Set `VITE_BRUTAL_CLOUD_URL` to the verified HTTPS origin of a Brutal-owned Cloud deployment
when building a Mac beta. Until that origin is configured, Settings supports connecting a
self-hosted server and the app skips hosted Cloud discovery. Keep the Cloud server and its
PostgreSQL, object storage, and sign-in configuration separate from usage stats. See the
[deployment guide](../packages/cloud/deploy/README.md).

### Live room relay

Set `VITE_BRUTAL_TURN_CREDENTIALS_URL` to the same Brutal-controlled HTTPS credential endpoint when
building the Mac beta and the public Rooms web app (`bun run build:rooms`). The URL is public
build configuration. Keep the provider API key on the server.

When the issuer is on a separate hostname, add its exact HTTPS origin to the Rooms page's
`connect-src` policy. Check the response headers on a deployed `/rooms/<room-id>/` URL and
verify that the browser actually sends the credential request. The endpoint URL must resolve
directly to the issuer because the client rejects redirects.

Prepare the staged Vercel configuration from the deployed site's configuration and Rooms
index plus the new `build:rooms` index. Use the same endpoint environment variable for both
the build and this command.

```sh
bun tools/release/release-packages/src/rooms/prepare-policy.ts \
  current/vercel.json current/rooms/index.html built/index.html staged/vercel.json
```

The command updates the generated boot script hash and issuer origin in the Rooms header.
Review the staged configuration and test the credential request before deploying it.

After enabling issuance, check the public relay before running the signed desktop-to-browser
room test. Use a new disposable room URL and the same endpoint configured in both builds.

```sh
room_id="$(openssl rand -hex 16)"
VITE_BRUTAL_TURN_CREDENTIALS_URL=https://rooms-turn.brutal.sh/ice \
  bun tools/release/release-packages/src/rooms/verify-relay.ts "https://brutal.sh/rooms/$room_id/"
```

The check requires the deployed policy to allow the issuer and requests temporary credentials for
both supported origins. It reports server counts and leaves all credential values out of its output.
A passing check qualifies the HTTP setup. The separate-network room test verifies document delivery,
two-way edits and reconnect.

At room entry, the client sends a GET without cookies. The endpoint returns an
`iceServers` array of TURN entries with `urls`, `username` and `credential` values. Allow the
deployed Rooms origin and the desktop webview origin in the endpoint's CORS policy, give issued
credentials a finite lifetime that covers the intended room session, and use `Cache-Control: no-store`.
Apply server-side issuance and usage limits before exposing the endpoint. If the endpoint is
absent, unreachable or returns no usable credentials, peer discovery still runs with direct ICE.

The [Brutal TURN issuer Worker](../packages/cloud/deploy/cloudflare/wrangler.brutal-turn.jsonc)
provides the endpoint for Cloudflare Realtime TURN. Deploy it on a dedicated HTTPS
hostname under Brutal's domain and use its `/ice` URL for both builds. The Worker
accepts `https://brutal.sh` and the Mac webview origin `tauri://localhost`.
It runs separately from the editor, the Cloud service and usage reporting.

Keep `TURN_KEY_ID` and `TURN_KEY_API_TOKEN` in Worker secrets. The Worker issues four-hour
credentials from that key. The checked-in config disables issuance. Enable it with
`TURN_ENABLED=on` after the managed TURN key and the account's usage controls are in place.
The two rate limit bindings limit issuance per IP and across requests in each Cloudflare
location. They are approximate and do not cap billed relay bandwidth. Set account monitoring
and a rollback threshold before activation. Switch issuance off to stop minting new
credentials. Already issued credentials can remain valid until expiration or revocation.
[Cloudflare TURN credentials](https://developers.cloudflare.com/realtime/turn/generate-credentials/)
· [Worker rate limits](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)

Before releasing, verify document delivery, edits in both directions, and reconnect using the
signed app and the public Rooms URL on separate networks.

## Provider callbacks

OpenRouter native sign-in now acquires a loopback-only listener on an OS-assigned port before opening the system browser. Its callback is `http://localhost:<port>/auth/callback`. The existing PKCE exchange, per-attempt state validation, bounded request parsing, cancellation and listener cleanup remain in the flow. No hosted upstream relay receives the native callback. The browser popup flow remains separate.

The existing ChatGPT listener commands are reused with an optional provider argument; omitting it preserves ChatGPT's required port `1455`. A busy ChatGPT port is still reported as unavailable. No external provider's authentication or usage rules are bypassed. [OpenRouter documents localhost callbacks on arbitrary ports and PKCE](https://openrouter.ai/docs/guides/overview/auth/oauth).

## Executed checks

Bun `1.4.2` executed **68 focused tests, 0 failures**:

- 42 tests: updater scheduling/check behavior, OpenRouter PKCE and loopback IPC validation, shared sign-in lifecycle, MCP startup/error handling, discovery/socket paths.
- 26 tests: Cloud link contracts and app parsing, document links, Storybook-generated source links and exports.

Formatting checks passed for the changed OAuth, MCP spawning and Vite configuration files. These tests exercise local logic, temporary paths, mocked Tauri IPC and export output. They do not establish a signed native app launch, keychain access, installed URL-handler registration, or a live provider authorization/code exchange.

## Remaining runtime proof

- Generate native icons and build the fork. Run `cargo test --manifest-path desktop/Cargo.toml network::oauth::tests`, which includes a real local TCP callback/response/closure test with synthetic code and state.
- Use a separate macOS login for the signed candidate. Verify `brutal://` routing, MCP discovery and authentication, and document opening.
- Exercise OpenRouter sign-in with an explicitly chosen account and verify cancellation, retry, returned identity and authorized editor request. No live provider login or credential access was performed for these changes.
- Verify manual update failure wording in a developer build without an endpoint and confirm it makes no startup update request.

These are acceptance gaps, not completion claims. Full feature parity is tracked separately in [PARITY.md](PARITY.md).
