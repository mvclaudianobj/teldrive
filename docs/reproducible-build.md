# Reproducible release builds

The release builder uses a committed Git tree and digest-pinned Bun and Go images. It exports the selected ref into a clean temporary source directory, builds the UI and static server binary there, and leaves outputs and caches outside the checkout.

Requirements: Docker, Git, `tar`, `sha256sum`, and an x86_64 Linux host with Docker's `linux/amd64` support.

Pinned build images:

- Bun 1.4.4: `oven/bun:1.4.4-alpine@sha256:4cf82f5686b196504fe119db3fcd9185b191f82ece82c40680e597228ec6070a`
- Go 1.27.4: `golang:1.27.4-alpine@sha256:70bd7ddea8b6cbe5d6943cde279d6b67feb10cc924fb9100d1d8757c1575b280`

Start from a clean checkout. Set the source ref, release version, linker commit string, fixed UTC build date, and output directory. `OUT_DIR` must not exist and must be outside the checkout. `CACHE_DIR` may be reused between runs:

```sh
SOURCE_REF=2.0.15-marks.20261207.1 \
VERSION=2.0.15-marks.20261207.1 \
COMMIT=<release-commit> \
BUILD_DATE=2026-12-07T00:00:00Z \
OUT_DIR=/path/to/build/run-a \
CACHE_DIR=/path/to/build/cache \
scripts/build-reproducible.sh
```

Repeat from a second clean checkout with a different empty `OUT_DIR` and the same `SOURCE_REF`, `VERSION`, `COMMIT`, `BUILD_DATE`, and `CACHE_DIR`. Compare the outputs:

```sh
cmp /path/to/build/run-a/marksdrive /path/to/build/run-b/marksdrive
cmp /path/to/build/run-a/ui-dist.SHA256SUMS /path/to/build/run-b/ui-dist.SHA256SUMS
cmp /path/to/build/run-a/SHA256SUMS /path/to/build/run-b/SHA256SUMS
```

The builder runs the frozen Bun install, UI typecheck, Biome lint and production build, then downloads Go modules and compiles with `CGO_ENABLED=0`, `-trimpath`, and `-buildvcs=false`. `BUILD_DATE` and the linker metadata are explicit inputs. The output contains the `marksdrive` binary, a sorted SHA-256 manifest of every embedded UI asset, build metadata, and a checksum file. No configuration, credentials, local environment files, container runtime state, or deployment data are copied from the checkout.
