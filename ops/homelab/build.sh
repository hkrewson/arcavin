#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
build_image() {
  if [[ ${GITHUB_ACTIONS:-} == true ]]; then
    docker build --label "org.opencontainers.image.source=$GITHUB_SERVER_URL/$GITHUB_REPOSITORY" \
      --label "org.opencontainers.image.revision=$GITHUB_SHA" "$@"
  else
    docker build "$@"
  fi
}
npm ci
npm run check
build_image -f ops/Dockerfile.api -t "${ARCAVIN_IMAGE:-arcavin-homelab:local}" .
build_image -t "${SCRIPT_IMAGE:-arcavin-script-runner:local}" ops/script-runner
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
cp ops/homelab/{Dockerfile,nginx.conf} "$stage"
cp -R apps/web/dist "$stage/dist"
build_image -t "${STUDIO_IMAGE:-arcavin-studio:local}" "$stage"
