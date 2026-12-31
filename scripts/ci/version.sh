#!/usr/bin/env bash
# Accept vMAJOR.MINOR.PATCH, optionally followed by a prerelease such as -rc.1.
set -euo pipefail
number='(0|[1-9][0-9]*)'
part="($number|[0-9]*[a-zA-Z-][a-zA-Z0-9-]*)"
pattern="^v${number}[.]${number}[.]$number(-$part([.]$part)*)?$"
if [[ ! $1 =~ $pattern || ${#1} -gt 128 ]]; then
  echo 'Expected a version tag such as v1.2.3 or v1.2.3-rc.1' >&2
  exit 1
fi
