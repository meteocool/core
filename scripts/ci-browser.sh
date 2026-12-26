#!/usr/bin/env bash
# Installs what a UI test job runs in (.github/workflows/ui-tests.yml): the
# browser named first, the system packages it needs, and those named after it.
#
#   scripts/ci-browser.sh webkit fonts-liberation
#
# Takes half a minute as a rule. Now and then the package server nearest the
# machine sends a few kilobytes a second, which once held a release for the
# whole of the job's 40 minutes. So each try has a limit, and the next one
# asks another server.
set -euo pipefail

browser=$1
shift
packages=("$@")

TRIES=3
TRY_S=${TRY_S:-180}
MIRRORS=/etc/apt/apt-mirrors.txt

playwright="$PWD/node_modules/.bin/playwright"

# As root throughout: a limit set by a plain user cannot stop apt, which would go on and hold its lock.
system_packages() {
  sudo env "PATH=$PATH" timeout --kill-after=10 "$TRY_S" bash -c '
    "$1" install-deps "$2" && shift 2 && apt-get install -y --no-install-recommends "$@"
  ' _ "$playwright" "$browser" "${packages[@]}"
}

browser_itself() {
  timeout --kill-after=10 "$TRY_S" "$playwright" install "$browser"
}

# The list GitHub's machines take their server from, best first; the last one stays.
next_mirror() {
  if [ -f "$MIRRORS" ] && [ "$(wc -l < "$MIRRORS")" -gt 1 ]; then sudo sed -i 1d "$MIRRORS"; fi
  # Stopped while unpacking, dpkg finishes the package it is at, and then apt refuses to go on until it is set right.
  # By then it has all it needs on the disk.
  for _ in $(seq 30); do
    pgrep -x 'apt-get|dpkg' > /dev/null || break
    sleep 1
  done
  sudo dpkg --configure -a || true
  sudo apt-get install -y --fix-broken --no-download || true
}

for step in system_packages browser_itself; do
  for try in $(seq "$TRIES"); do
    if "$step"; then continue 2; fi
    echo "::warning::$step: try $try of $TRIES failed or took over $TRY_S s"
    if [ "$step" = system_packages ]; then next_mirror; fi
  done
  echo "::error::$step: gave up after $TRIES tries"
  exit 1
done
