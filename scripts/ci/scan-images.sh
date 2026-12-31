#!/usr/bin/env bash
# Save each image once. The scanner and release job use these same archives.
set -euo pipefail
mkdir -p images reports
failed=0
for name in server studio script-runner; do
  image="arcavin-$name:ci"
  docker image inspect --format '{{.Id}}' "$image" > "reports/$name.id"
  docker save --output "images/$name.tar" "$image"
  trivy image --input "images/$name.tar" --no-progress --skip-version-check \
    --format cyclonedx --output "reports/$name.cdx.json"
  trivy image --input "images/$name.tar" --no-progress --skip-version-check \
    --scanners vuln --severity HIGH,CRITICAL \
    --format json --output "reports/$name.json" || failed=1
done
(cd images && sha256sum ./*.tar > SHA256SUMS)
exit "$failed"
