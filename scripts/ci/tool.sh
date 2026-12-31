#!/usr/bin/env bash
# Linux x64 tools for hosted runners. Check the release archive before extraction.
set -euo pipefail
case "$1" in
  actionlint)
    url=https://github.com/rhysd/actionlint/releases/download/v1.7.12/actionlint_1.7.12_linux_amd64.tar.gz
    sha=8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8 ;;
  gitleaks)
    url=https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz
    sha=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb ;;
  trivy)
    url=https://github.com/aquasecurity/trivy/releases/download/v0.77.0/trivy_0.77.0_Linux-64bit.tar.gz
    sha=c9504e6ff8184b91e8e7266c84ad8538f76347f1e5488e07cb083855883cd9a6 ;;
  *) exit 2 ;;
esac
dir="${RUNNER_TEMP:?}/ci-tools"
mkdir -p "$dir"
curl --proto '=https' --proto-redir '=https' -fsSL --retry 3 "$url" -o "$dir/$1.tgz"
echo "$sha  $dir/$1.tgz" | sha256sum -c -
tar -xzf "$dir/$1.tgz" -C "$dir" "$1"
echo "$dir" >> "${GITHUB_PATH:?}"
