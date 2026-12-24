#!/usr/bin/env bash
# Installs the system libraries WebKit needs (221 MB of Ubuntu packages) on a
# GitHub-hosted runner. The runner's first apt mirror, azure.archive.ubuntu.com,
# sometimes stops answering or slows to a trickle, and apt then waits until the
# job times out. A normal install takes 30 to 50 s, so the first try gets 120 s.
# The second try drops that mirror; packages already downloaded are reused.
set -euo pipefail
cd "$(dirname "$0")/../../tests/e2e-tests"

# sudo is outside timeout: a normal user cannot stop the root apt process.
install() {
  sudo timeout -k 5 "$1" "$(command -v node)" node_modules/@playwright/test/cli.js install-deps webkit
}

install 120 || {
  echo "::warning::apt did not finish; retrying without azure.archive.ubuntu.com"
  sudo sed -i '/azure/d' /etc/apt/apt-mirrors.txt
  # If the limit hit while packages were being unpacked, apt refuses to run
  # until dpkg and the missing dependencies are repaired.
  sudo dpkg --configure -a || true
  sudo timeout -k 5 120 apt-get install -y --fix-broken --no-install-recommends
  install 180
}
