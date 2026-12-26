#!/bin/sh
# Install the reMarkable board's own pinned Forge CLI (package.json + package-lock.json next to this script) into
# ~/.local/share/remarkable-board/forge-cli, so sources/forge_installs.py never depends on conf-app's node_modules.
#
#   ink-display/board/forge-cli/install.sh            # node = Volta's default node (resolved to the real binary)
#   NODE=/path/to/bin/node ink-display/board/forge-cli/install.sh
#
# Writes <dest>/node (a link to the real node binary, never the Volta shim) and <dest>/node_modules via `npm install
# --ignore-scripts` against the committed lockfile (`npm ci` rejects that lockfile: npm reports the optional
# @colors/colors as missing). Credentials are not installed here; the board passes FORGE_EMAIL and FORGE_API_TOKEN from
# conf-app's .env.forge.local at run time. Re-running replaces the install. Set REMARKABLE_FORGE_CLI_DIR to install
# elsewhere (the board itself only reads the default location).
set -eu

here=$(cd "$(dirname "$0")" && pwd)
dest=${REMARKABLE_FORGE_CLI_DIR:-$HOME/.local/share/remarkable-board/forge-cli}
want=$(sed -n 's/.*"@forge\/cli": *"\([^"]*\)".*/\1/p' "$here/package.json" | head -1)

if [ -z "${NODE:-}" ]; then
  if command -v volta >/dev/null 2>&1; then
    NODE=$(cd "$HOME" && volta which node)
  else
    NODE=$(command -v node || true)
  fi
fi
[ -n "$NODE" ] && [ -x "$NODE" ] || { echo "install.sh: no node binary; set NODE=/path/to/bin/node" >&2; exit 1; }
NODE=$(cd "$(dirname "$NODE")" && pwd -P)/$(basename "$NODE")
case "$NODE" in
  */.volta/bin/*) echo "install.sh: $NODE is the Volta shim; set NODE to a real node binary" >&2; exit 1 ;;
esac
node_dir=$(dirname "$NODE")
[ -x "$node_dir/npm" ] || { echo "install.sh: no npm next to $NODE" >&2; exit 1; }

stage=$(mktemp -d "${TMPDIR:-/tmp}/board-forge-cli.XXXXXX")
trap 'rm -rf "$stage"' EXIT
cp "$here/package.json" "$here/package-lock.json" "$stage/"
(cd "$stage" && env PATH="$node_dir:/usr/bin:/bin" "$node_dir/npm" install --ignore-scripts --no-audit --no-fund --loglevel=error)
ln -s "$NODE" "$stage/node"

got=$(env PATH="$node_dir:/usr/bin:/bin" "$stage/node" -p "require('$stage/node_modules/@forge/cli/package.json').version")
[ "$got" = "$want" ] || { echo "install.sh: installed @forge/cli $got, expected $want" >&2; exit 1; }

mkdir -p "$(dirname "$dest")"
rm -rf "$dest.old"
[ ! -e "$dest" ] || mv "$dest" "$dest.old"
mv "$stage" "$dest"
trap - EXIT
rm -rf "$dest.old"
echo "installed @forge/cli $got into $dest (node $("$dest/node" --version) at $NODE)"
