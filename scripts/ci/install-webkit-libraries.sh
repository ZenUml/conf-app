#!/usr/bin/env bash
# Installs the system libraries WebKit needs (221 MB of Ubuntu packages) on a
# GitHub-hosted runner. The runner's first apt mirror, azure.archive.ubuntu.com,
# sometimes stops answering or slows to a trickle, and apt then waits until the
# job times out. So the download has a time limit, and the second try drops that
# mirror. Files already downloaded are reused.
set -euo pipefail
cd "$(dirname "$0")/../../tests/e2e-tests"

# Only the download is limited: stopping dpkg half way breaks the next try.
download_only=/etc/apt/apt.conf.d/99download-only
trap 'sudo rm -f "$download_only"' EXIT
echo 'APT::Get::Download-Only "true";' | sudo tee "$download_only"

# sudo is outside timeout: a normal user cannot stop the root apt process.
download() {
  sudo timeout -k 5 "$1" "$(command -v node)" node_modules/@playwright/test/cli.js install-deps webkit
}

# Leave more time for the slower fallback. Even with both kill grace periods
# the two attempts take at most 30 + 75 + 2 * 5 = 115 seconds.
download 30 || {
  echo "::warning::apt did not finish; retrying without azure.archive.ubuntu.com"
  sudo sed -i '/azure/d' /etc/apt/apt-mirrors.txt
  download 75
}

# The runner may already have all required packages.
shopt -s nullglob
packages=(/var/cache/apt/archives/*.deb)
if (( ${#packages[@]} )); then
  sudo apt-get -o APT::Get::Download-Only=false install -y --no-install-recommends --no-download "${packages[@]}"
fi
