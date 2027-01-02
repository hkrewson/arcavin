#!/usr/bin/env bash
# Rehearsals pass the disposable credential on stdin over the API's loopback.
set -euo pipefail
cid=$(ops/homelab/lab.sh compose ps -q api)
[[ -n $cid ]]
exec docker run --rm -i --network "container:$cid" --read-only --cap-drop ALL \
  --security-opt no-new-privileges:true --entrypoint curl \
  curlimages/curl@sha256:7e4453d5b75226300a567e6b7b865d8c0da503d1550bbf5cd57849d69c8d9d4c "$@"
