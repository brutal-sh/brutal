# Deploying OpenPencil Cloud

OpenPencil Cloud runs as one Node 22+ process in front of PostgreSQL and an S3-compatible object
store, with optional SMTP for email, or on Cloudflare Workers by copying [`cloudflare/`](./cloudflare). The project's own deployments
live in [`openpencil/`](./openpencil). See
[security.md](./security.md) for hardening checks.

## Local development

From the repository root, with Docker running:

```sh
bun run cloud:dev
# OpenPencil Cloud: https://<branch>.cloud.open-pencil.localhost
# Captured email:  https://<branch>.mail.open-pencil.localhost
```

The command starts PostgreSQL, SeaweedFS, and Mailpit from [`compose.yml`](./compose.yml) as a
Compose project named after the branch, publishes them on free loopback ports, gives SeaweedFS and
Mailpit HTTPS addresses through Portless, writes an ignored TOML file with the branch's Portless
URLs under `generated/`, and runs the Cloud server on the host with `bun --watch` behind Portless.
Browsers upload straight to object storage, and Safari blocks plain HTTP requests from an HTTPS
page, so storage needs its HTTPS address too. Email and password sign-up is enabled, and every
message lands in Mailpit.

`bun run cloud:dev:down` stops the services and removes the Mailpit and storage routes; their volumes
are kept.

## Self-hosting

Building, configuring, and running a server, the editor address, the first administrator, operator
commands, email, storage, backups, and upgrades are covered in the
[self-hosting guide](https://openpencil.dev/reference/self-hosting-cloud)
(`packages/docs/reference/self-hosting-cloud.md`). The example files it refers to are here:
[`openpencil-cloud.example.toml`](./openpencil-cloud.example.toml) and [`.env.example`](./.env.example).
[`Dockerfile`](./Dockerfile) builds the published image, `ghcr.io/open-pencil/cloud`, from the
repository root, and [`compose.self-hosted.yml`](./compose.self-hosted.yml) runs it on one machine
with [`self-hosted/openpencil-cloud.toml`](./self-hosted/openpencil-cloud.toml).

## End-to-end tests

```sh
bun --filter @open-pencil/cloud test:e2e         # PostgreSQL and SeaweedFS
bun --filter @open-pencil/cloud test:e2e:garage  # Garage S3 compatibility
bun --filter @open-pencil/cloud test:e2e:cloudflare  # the Worker under wrangler dev
```

The Cloudflare run needs `dist-cloud/` (`bun run build:cloud`), which the Worker serves.

Each runner starts an isolated Compose project and removes it with its volumes afterwards. The main
suite checks object-store readiness, a presigned single PUT and a 33 MiB three-part multipart upload
(ordered ETags, metadata SHA-256, size, verified GET, deletion), then the full revision flow against
real PostgreSQL: migrations, idempotent commits, stale-base conflicts, multipart cleanup, usage, and
soft deletion.

The Garage profile ([`compose.garage.yml`](./compose.garage.yml)) pins Garage `v2.3.0` as a single
node. Configure Cloud for it with `region = "garage"`, `force_path_style = true`, and
`checksum_verification = "metadata"`, and leave server-side encryption unset.

## Brutal Rooms credential endpoint

The [Pages ingress](./cloudflare/rooms-ingress) forwards only `/ice` to the private
[`brutal-rooms-turn` Worker](./cloudflare/wrangler.brutal-turn.jsonc). The Worker owns credential
issuance, request limits, and origin checks. Its public preview and Workers URLs are disabled.
The checked-in Worker configuration starts with `TURN_ENABLED=off`. Credentials are Worker secrets.

From `packages/cloud`, start the local issuer with the pinned Wrangler:

```sh
bunx --no-install wrangler dev --local --config deploy/cloudflare/wrangler.brutal-turn.jsonc --ip 127.0.0.1 --port 18742
```

From `packages/cloud/deploy/cloudflare/rooms-ingress`, start the local Pages service in another
terminal:

```sh
bunx --no-install wrangler pages dev --ip 127.0.0.1 --port 18743 --service TURN_ISSUER=brutal-rooms-turn
curl -i -H 'Origin: https://brutal.sh' http://127.0.0.1:18743/ice
```

Expect HTTP 503 with the matching origin and `Cache-Control: no-store`. An unrelated origin receives
403 and an unrelated path receives 404. The local rehearsal uses no provider credentials.

For production, deploy the issuer and Pages project with issuance off. Associate
`rooms-turn.brutal.sh` with the Pages project, then add the CNAME using the site's existing DNS
provider. Confirm the route and the per-client rate limit through the actual hostname before setting
`VITE_BRUTAL_TURN_CREDENTIALS_URL=https://rooms-turn.brutal.sh/ice` for both the desktop and Rooms
web builds. Stage the exact issuer origin in the Rooms site's `connect-src` using
`tools/release/release-packages/src/rooms/prepare-policy.ts`.

Enable issuance after approval for metered TURN traffic. Exercise document delivery, edits in
both directions, and reconnect between the signed desktop app and public browser on separate
networks. To stop new credentials, turn issuance off on the Worker. Already issued credentials
remain valid for up to four hours.
