#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
BUN_IMAGE='oven/bun:1.4.4-alpine@sha256:4cf82f5686b196504fe119db3fcd9185b191f82ece82c40680e597228ec6070a'
GO_IMAGE='golang:1.27.4-alpine@sha256:70bd7ddea8b6cbe5d6943cde279d6b67feb10cc924fb9100d1d8757c1575b280'

: "${SOURCE_REF:?Set SOURCE_REF to a committed Git ref}"
: "${VERSION:?Set VERSION for the release}"
: "${COMMIT:?Set the commit string embedded in the binary}"
: "${BUILD_DATE:?Set a fixed UTC build date}"
: "${OUT_DIR:?Set a new output directory outside the checkout}"
CACHE_DIR="${CACHE_DIR:-${OUT_DIR}.cache}"

for tool in docker git tar sha256sum find sort xargs; do
  command -v "$tool" >/dev/null 2>&1 || { printf 'required tool missing: %s\n' "$tool" >&2; exit 1; }
done
[[ "$(uname -m)" == 'x86_64' ]] || { echo 'build requires an x86_64 host' >&2; exit 1; }

case "$OUT_DIR" in
  /*) ;;
  *) echo 'OUT_DIR must be an absolute path' >&2; exit 1 ;;
esac
case "$CACHE_DIR" in
  /*) ;;
  *) echo 'CACHE_DIR must be an absolute path' >&2; exit 1 ;;
esac
[[ "$OUT_DIR" != '/' && "$CACHE_DIR" != '/' ]] || { echo 'build paths cannot be filesystem root' >&2; exit 1; }
mkdir -p -- "$(dirname -- "$OUT_DIR")" "$(dirname -- "$CACHE_DIR")"
OUT_DIR="$(cd -- "$(dirname -- "$OUT_DIR")" && pwd -P)/$(basename -- "$OUT_DIR")"
CACHE_DIR="$(cd -- "$(dirname -- "$CACHE_DIR")" && pwd -P)/$(basename -- "$CACHE_DIR")"
case "$OUT_DIR/" in
  "$ROOT/"*) echo 'OUT_DIR must be outside the checkout' >&2; exit 1 ;;
esac
case "$CACHE_DIR/" in
  "$ROOT/"*) echo 'CACHE_DIR must be outside the checkout' >&2; exit 1 ;;
esac
case "$CACHE_DIR/" in
  "$OUT_DIR/"*) echo 'CACHE_DIR must be separate from OUT_DIR' >&2; exit 1 ;;
esac
case "$OUT_DIR/" in
  "$CACHE_DIR/"*) echo 'CACHE_DIR must be separate from OUT_DIR' >&2; exit 1 ;;
esac
[[ ! -e "$OUT_DIR" ]] || { echo 'OUT_DIR already exists; choose a new directory' >&2; exit 1; }
[[ -z "$(git -C "$ROOT" status --porcelain)" ]] || { echo 'checkout must be clean' >&2; exit 1; }
SOURCE_SHA="$(git -C "$ROOT" rev-parse --verify "${SOURCE_REF}^{commit}")"

mkdir -p "$OUT_DIR" "$CACHE_DIR/bun" "$CACHE_DIR/go-mod" "$CACHE_DIR/go-build"
CACHE_DIR="$(cd -- "$CACHE_DIR" && pwd -P)"
SOURCE_DIR="$OUT_DIR/source"
mkdir "$SOURCE_DIR"
cleanup() { rm -rf -- "$SOURCE_DIR"; }
trap cleanup EXIT

git -C "$ROOT" archive --format=tar "$SOURCE_SHA" | tar -xf - -C "$SOURCE_DIR"
uid="$(id -u)"
gid="$(id -g)"

docker run --rm --platform linux/amd64 --user "$uid:$gid" \
  -e BUN_INSTALL_CACHE_DIR=/cache/bun -e CI=1 \
  -v "$SOURCE_DIR:/src" -v "$CACHE_DIR/bun:/cache/bun" -w /src \
  "$BUN_IMAGE" bun install --frozen-lockfile --cwd ui

docker run --rm --platform linux/amd64 --user "$uid:$gid" \
  -e BUN_INSTALL_CACHE_DIR=/cache/bun -e CI=1 -e VERSION="$VERSION" \
  -v "$SOURCE_DIR:/src" -v "$CACHE_DIR/bun:/cache/bun" -w /src \
  "$BUN_IMAGE" sh -euc 'bun --version; bun run --cwd ui typecheck; bun run --cwd ui biome lint src; VERSION="$VERSION" bun run --cwd ui build'

[[ -n "$(find "$SOURCE_DIR/ui/dist" -type f -print -quit)" ]] || { echo 'UI build produced no files' >&2; exit 1; }
(
  cd "$SOURCE_DIR/ui/dist"
  find . -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum
) > "$OUT_DIR/ui-dist.SHA256SUMS"

docker run --rm --platform linux/amd64 --user "$uid:$gid" \
  -e GOMODCACHE=/cache/go-mod -e GOCACHE=/cache/go-build \
  -e GOPROXY=https://proxy.golang.org,direct \
  -e VERSION="$VERSION" -e COMMIT="$COMMIT" -e BUILD_DATE="$BUILD_DATE" \
  -v "$SOURCE_DIR:/src" -v "$CACHE_DIR/go-mod:/cache/go-mod" \
  -v "$CACHE_DIR/go-build:/cache/go-build" -v "$OUT_DIR:/out" -w /src \
  "$GO_IMAGE" sh -euc 'go version; go mod download; CGO_ENABLED=0 go build -trimpath -buildvcs=false -ldflags "-s -w -X main.version=$VERSION -X main.commit=$COMMIT -X main.date=$BUILD_DATE" -o /out/marksdrive ./cmd/teldrive'

cat > "$OUT_DIR/build-info.txt" <<EOF
source_ref=$SOURCE_REF
source_sha=$SOURCE_SHA
version=$VERSION
commit=$COMMIT
build_date=$BUILD_DATE
bun_image=$BUN_IMAGE
go_image=$GO_IMAGE
EOF
(cd "$OUT_DIR" && sha256sum marksdrive ui-dist.SHA256SUMS build-info.txt > SHA256SUMS)
printf 'Build complete: %s\n' "$OUT_DIR"
