#!/bin/sh
# Package launcher/ as a signed CleanHome.wgt and, given a TV IP, install it on a TV in Developer Mode.
#   scripts/build.sh <certificate-profile> [tv-ip]
# Needs Samsung's Tizen CLI (`tizen` and `sdb` on PATH) and a certificate profile whose distributor
# certificate includes the TV's DUID. README "Install the launcher" has the one-time setup.
set -eu
PROFILE=${1:?usage: scripts/build.sh <certificate-profile> [tv-ip]}
TV=${2:-}
ROOT=$(cd "$(dirname "$0")/.." && pwd)
command -v tizen >/dev/null || { echo "tizen CLI not found: install the Tizen Studio CLI and Samsung TV extensions" >&2; exit 1; }

# The Tizen CLI fails without a useful error on paths with spaces, and this folder has one.
BUILD=$(mktemp -d /tmp/cleanhome.XXXXXX)
rsync -a --exclude dev-mock.js "$ROOT/launcher/" "$BUILD/CleanHome/"
tizen package -t wgt -s "$PROFILE" -- "$BUILD/CleanHome"
WGT=$(ls "$BUILD/CleanHome"/*.wgt | head -1)
mkdir -p "$ROOT/build"
cp "$WGT" "$ROOT/build/CleanHome.wgt"
echo "Built $ROOT/build/CleanHome.wgt"

if [ -n "$TV" ]; then
  sdb connect "$TV:26101"
  cd "$BUILD/CleanHome" && tizen install -n "$(basename "$WGT")" -s "$TV:26101"
fi
