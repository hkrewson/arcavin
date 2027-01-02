#!/usr/bin/env bash
# Save each image once. The scanner and release job use these same archives.
set -euo pipefail
mkdir -p images reports
failed=0
for name in server studio script-runner; do
  image="arcavin-$name:${ARCAVIN_SCAN_TAG:-ci}"
  [[ $(docker image inspect --format '{{.Config.User}}' "$image") == 10001:10001 ]]
  docker image inspect --format '{{.Id}}' "$image" > "reports/$name.id"
  docker save --output "images/$name.tar" "$image"
  trivy image --input "images/$name.tar" --no-progress --skip-version-check \
    --format cyclonedx --output "reports/$name.cdx.json"
  trivy image --input "images/$name.tar" --no-progress --skip-version-check \
    --scanners vuln --list-all-pkgs --severity HIGH,CRITICAL \
    --format json --output "reports/$name.json" || failed=1
  jq -e --arg id "$(jq -er '.Metadata.ImageID' "reports/$name.json")" '
    (.components | length > 0) and
    any(.metadata.component.properties[]; .name == "aquasecurity:trivy:ImageID" and .value == $id)
  ' "reports/$name.cdx.json" >/dev/null
  cp "reports/$name.cdx.json" images/
done
(cd images && sha256sum ./*.tar ./*.cdx.json > SHA256SUMS)
exit "$failed"
