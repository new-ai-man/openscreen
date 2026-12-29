# Playbook: GitHub Actions builds, CNB Releases updates

Copy this document into another project and give it to that project's AI together with
the reference files from this repository:

- `scripts/publish-cnb-release.mjs`
- `scripts/mac-update-feed.mjs`
- `scripts/publish-cnb-release.test.mjs`
- `scripts/mac-update-feed.test.mjs`
- the `Publish to CNB Releases` job in `.github/workflows/build.yml`

The pattern replaces GitHub Releases and third-party OSS update buckets with one public
CNB repository. GitHub Actions is only the build farm; CNB Releases is the download and
update server.

Validated end to end on Bluer Screen v2.5.0 (GitHub Actions run 52322689826,
2026-12-29): the publish job created the CNB releases, `latest.yml` and
`latest-mac.yml` are anonymously downloadable, each lists both Windows/macOS
architectures, every installer/DMG/blockmap URL returns 200 with the expected size,
and no GitHub Release is created.

## Architecture

```
GitHub Actions (Windows + macOS matrix)
  └─ build each arch / each platform job, run electron-builder with --publish never
      ├─ upload installer + blockmap as a GitHub Actions artifact
      └─ upload update-info-<job>.json (version, file, size, sha512) as an artifact

Publish job (ubuntu-latest, after all builds finish)
  ├─ download only the installer artifacts
  ├─ flatten files into one staging directory; fail on duplicate file names
  ├─ merge platform update metadata into one latest.yml and one latest-mac.yml
  ├─ upload immutable installers under release tag vX.Y.Z on CNB
  └─ if stable: rewrite asset URLs to the vX.Y.Z release and upload
                 latest.yml / latest-mac.yml to the fixed CNB release tag `latest`
```

The app's update feed URL never changes:

```
https://cnb.cool/<org>/<repo>/-/releases/download/latest
```

`latest` contains only `latest.yml` and `latest-mac.yml` for the latest **stable**
release and is overwritten on each stable publish. Each installer stays under its own
immutable `<tag>` release. A prerelease (`vX.Y.Z-rc.N`, `-beta.N`, `-alpha.N`) publishes
only its own tag and never touches `latest`.

Windows `latest.yml` and macOS `latest-mac.yml` must each list both architectures, not
whichever architecture finished last. Jobs must therefore upload JSON sidecars and the
publish job merges them. A formulaic electron-builder publish upload writes each job's
own `latest.yml` over the other one; don't do that.

## Prerequisites

1. **Public GitHub repository.** On a GitHub Free account, Actions minutes on a
   private repository are metered; Windows costs 2× and macOS 10×. Exhausted free
   minutes or a spending limit stop jobs before they start with an annotation such as
   `The job was not started because recent account payments have failed or your
   spending limit needs to be increased`. Public repositories use standard hosted
   runners without that limit. Make the repository public (`gh repo edit <owner>/<repo>
   --visibility public --accept-visibility-change-consequences`) or fund Actions on
   the account.
2. **Public CNB repository.** Anonymous download of update metadata and installers
   must work. A private CNB repository requires a token in every client and is not
   suitable for this feed without adding auth to the updater.
3. **CNB API token.** Create a token with repository code and release write access
   (`repo-code:rw`, `repo-release:rw`), and store it as the `CNB_TOKEN` secret in the
   GitHub `release` environment (or repository secrets):
   `gh secret set CNB_TOKEN --env release --repo <owner>/<repo>`.
   Never commit it. For the mirror-push step, CNB git HTTPS auth uses the token
   directly with username `cnb`: `https://cnb:${CNB_TOKEN}@cnb.cool/<org>/<repo>.git`.
4. **Tag = package version.** Tag `vX.Y.Z` must match `package.json` version `X.Y.Z`.
   Let `-` in the version identify a prerelease.

## Repository changes

### 1. Renderer/desktop publish config

Declare a single generic provider in `electron-builder` config and point it at the
fixed CNB `latest` release URL:

```json5
"publish": [
  {
    "provider": "generic",
    "url": "https://cnb.cool/<org>/<repo>/-/releases/download/latest"
  }
]
```

Keep platform-specific configs without a publish block if that target must not
auto-update (for example a Windows Store appx target). Every build still passes
`--publish never`: electron-builder only writes `app-update.yml` into resources, and
the workflow handles uploads. If the URL must vary by fork, replace env placeholders
in the packaged `app-update.yml` during `afterPack`; otherwise a fixed URL is simpler.

Client code should read the generic feed URL from packaged `app-update.yml` (or point
`electron-updater` at the same fixed URL), fetch `<feed>/latest.yml` on Windows or
`<feed>/latest-mac.yml` on macOS, compare versions and let the updater download.
The files in `latest.yml` point at version-tag URLs, so downloads never come from the
mutable `latest` tag.

### 2. Per-job metadata sidecars

Each platform/arch build calls a small helper to write
`update-info-<platform>-<arch>.json` containing:

```json
{
  "version": "2.5.0",
  "releaseDate": "2026-12-29T00:00:00.000Z",
  "path": "OpenScreen-2.5.0-win-x64.exe",
  "files": [
    {
      "url": "OpenScreen-2.5.0-win-x64.exe",
      "sha512": "<base64 sha512>",
      "size": 123456789
    }
  ]
}
```

Each `files[]` entry is one installer or update archive (Windows `.exe`, macOS `.zip`),
with `url`, base64 `sha512` and byte `size`. Windows `.exe.blockmap` files are uploaded
alongside for differential downloads but are not separate `files[]` entries. Upload
**only** installers/archives, blockmaps, and this JSON as workflow artifacts; do not
let a job publish directly.

The merge helper receives the sidecars for Windows or macOS and writes one feed:

```yaml
version: 2.5.0
files:
  - url: OpenScreen-2.5.0-win-x64.exe
    sha512: ...
    size: ...
  - url: OpenScreen-2.5.0-win-arm64.exe
    sha512: ...
    size: ...
path: OpenScreen-2.5.0-win-x64.exe
sha512: ...
releaseDate: ...
```

macOS uses `latest-mac.yml` with its ZIP update archives (one per architecture). The DMG
is uploaded as a manual download but is never a feed entry: electron-updater's
`MacUpdater` accepts only ZIPs (`ERR_UPDATER_ZIP_FILE_NOT_FOUND` otherwise). A ZIP made
with `ditto` has no blockmap; `MacUpdater` falls back to a full-ZIP download when no
differential cache exists, so no macOS `.zip.blockmap` is required. Assert the expected
count of feed entries and required architectures before upload; fail the job if the
feed is missing or an architecture is absent. Keep the sidecars out of the public
release.

### 3. CNB release publisher

`publish-cnb-release.mjs <version-tag> <stage-dir> <is-prerelease>` uploads a flat
staging directory to CNB Releases. Required environment: `CNB_REPO` (`org/repo`),
`CNB_TOKEN`, `TAG`, `STAGE_DIR`, `IS_PRERELEASE` (true/false).

CNB OpenAPI details, all with headers `Accept: application/vnd.cnb.api+json` and
`Authorization: Bearer <token>`:

1. Look up `GET /<repo>/-/releases/tags/<tag>`. A 404 means create it with
   `POST /<repo>/-/releases` (`{ tag_name, name, body, prerelease, make_latest }`).
   Reuse the release ID on retries.
2. For each asset:
   - `POST /<repo>/-/releases/<id>/asset-upload-url` with
     `{ asset_name, size, overwrite: true, ttl: 0 }` to get `upload_url` and `verify_url`.
   - `PUT` the file bytes to `upload_url` (binary body, matching size).
   - `POST <verify_url>&ttl=0` (append query with `&` when the URL already has a
     query) with the API auth headers to confirm the upload permanently. Without the
     `ttl=0` confirmation the asset is temporary and disappears.
3. Upload installers/blockmaps to the version-tag release.
4. For stable releases only, replace each asset URL in `latest.yml` and
   `latest-mac.yml` with its absolute version-tag download URL before uploading those
   two small files to the `latest` release. Relative URLs would resolve against
   `latest` and break downloads. Never expose the sidecars.

Public asset URL shape:

```
https://cnb.cool/<org>/<repo>/-/releases/download/<tag>/<asset-name>
```

The script is idempotent enough to rerun after a partial failure: it looks up existing
releases by tag and overwrites assets in place.

### 4. Workflow shape

- `workflow_dispatch` inputs: `arch` (`both`, `x64`, `arm64`), optional `release_tag`.
  Build only the platforms you ship (for this project: Windows x64/arm64 and macOS
  x64/arm64; a Store package is separate and never uploaded to the update feed).
- Build jobs set `contents: read`, `--publish never`, use a matrix for platform/arch,
  and run the project's native dependency prep before packaging (`npm ci`, native
  helper build, etc. per project).
- Upload artifacts with explicit names containing only the installer, `.blockmap`,
  and the `update-info-*.json` sidecar.
- Publish job:
  - `needs` every build job; `if: always()` must be false or controlled with
    `if: needs.build.result == 'success' && ...` so partial matrices do not publish.
  - `runs-on: ubuntu-latest`, `permissions: contents: read`, environment `release`.
  - `actions/download-artifact` with explicit artifact names into
    `artifacts/<name>/` (not `pattern: '*'` that catches the wrong packages).
  - flatten to `stage/`, reject duplicate basenames, run feed merge and feed checks.
  - run `node scripts/publish-cnb-release.mjs "$TAG" "$STAGE_DIR" "$IS_PRERELEASE"`
    with `CNB_REPO`, `CNB_TOKEN`, `TAG`, `STAGE_DIR`, `IS_PRERELEASE`.
  - optionally push the built commit/tag to the CNB mirror after publish using the
    token-authenticated URL above (needs `fetch-depth: 0`).
- Checkout with `fetch-depth: 0` if mirroring to CNB. Cancel in-progress runs per ref
  so a rerun does not race another publish.

## Verification checklist

Run once with a real version tag, then confirm:

```bash
# Anonymous feed is 200 and contains the expected version and both architectures
curl -fsSL https://cnb.cool/<org>/<repo>/-/releases/download/latest/latest.yml
curl -fsSL https://cnb.cool/<org>/<repo>/-/releases/download/latest/latest-mac.yml
# Every asset URL printed in the feed is 200, and version-tag assets are immutable
curl -fsIL "$(curl -fsSL .../latest.yml | sed -n 's/^  - url: //p')" | head -n 1
```

- The publish job succeeds on both stable and prerelease semantics: stable moves
  `latest`; prerelease creates only its own tag and leaves `latest` alone.
- `curl -I` on `latest/latest.yml` shows a recent timestamp after a new stable tag.
- On the validated Bluer Screen v2.5.0 run, `latest.yml` and `latest-mac.yml` each
  reported `version: 2.5.0` with two absolute `v2.5.0` asset URLs; anonymous `HEAD`
  checks returned 200 for all four installers (`.exe` and `.zip`), both Windows
  `.exe.blockmap` files, and both macOS `.dmg` files. A macOS `.zip.blockmap` is
  expected to be absent (404) and is not used.
- Unit-test the publisher against a local mock HTTP server (verify lookup, create,
  upload URL, verify `ttl=0`, asset ordering, version-tag URLs in feeds, prerelease
  not touching `latest`, duplicate basenames) and the feed merge (arch entries,
  sha512, version); run the project's normal test/lint checks.

## Pitfalls learned in practice

- A private GitHub repo can burn its Free Actions minute budget quickly with repeated
  Windows/macOS matrix runs. The job may fail in seconds with no runner assigned and
  only a billing annotation; this is not a code failure. Make the repo public for
  open-source builds or fund Actions.
- One `latest.yml` per matrix job overwrites the other architecture's feed. Sidecars
  plus one merge job are required.
- Electron-updater downloads `path`/`files[].url` relative to the feed URL unless
  they are absolute. Rewrite them to the version tag before uploading `latest`.
- CNB upload has three requests; a missing verify call (with `ttl=0`) leaves the
  asset temporary even though the PUT returned 200.
- Do not upload `update-info-*.json`, blockmaps-only jobs, or Store packages to the
  public feed. Only the exact installer files and merged feeds should appear.
- Platform build jobs can fail for unrelated SDK/toolchain reasons. Keep feeds fed
  with both architectures and verify each installer is newer than the previous
  release before testing an update.

## Prompt to give another project's AI

Read `github-actions-cnb-release-playbook.md` and the reference scripts/job listed
at the top. In this repository, move installer distribution and auto-updates from
GitHub Releases/OSS to a public CNB repository using this exact architecture: GitHub
Actions builds with `--publish never`, per-job JSON sidecars, a single publish job
that merges `latest.yml`/`latest-mac.yml` for Windows and macOS, immutable tag
releases plus a mutable `latest` feed release, and generic provider feed URL
`https://cnb.cool/<org>/<repo>/-/releases/download/latest`. Adapt platform names,
artifact globs, package manager and update-checker integration to this project's
conventions, keep unrelated platform targets out of the feed, add unit tests for the
publisher and feed merge, run the project's checks, then verify the public feed URLs
and both-architecture entries. Do not commit tokens.
