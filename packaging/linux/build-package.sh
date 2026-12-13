#!/usr/bin/env bash
# Builds the app and installs it as a pacman package on Arch/Omarchy.
#
#   packaging/linux/build-package.sh            # build, package, install
#   packaging/linux/build-package.sh --no-install
#
# The package is tracked by pacman, so it can be removed with `pacman -R dot-music-bin`
# and shows up in the launcher with its icon. Re-run this after changing the app.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
install=1
if [[ "${1:-}" == "--no-install" ]]; then
  install=0
fi

cd "$repo"
npm run tauri build -- --no-bundle

install -m755 src-tauri/target/release/dot-music "$here/dot-music"
install -m644 src-tauri/icons/icon.png "$here/dot-music.png"

cd "$here"
makepkg -f

package=$(find "$here" -maxdepth 1 -name 'dot-music-bin-*.pkg.tar.zst' -printf '%T@ %p\n' | sort -n | tail -1 | cut -d' ' -f2-)
echo "Built $package"

if (( install )); then
  omarchy-shell -q omarchy.polkit expect "pacman -U --noconfirm $package" "Install dot(.)music as a system package"
  pkexec pacman -U --noconfirm "$package"
  echo "Installed. Launch it from the app launcher or run: dot-music"
fi
