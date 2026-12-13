#!/bin/sh
# Opens the Linux build on a virtual screen, tries to play a song, and keeps screenshots, the
# app's log and whether any sound was playing, in ./smoke. For CI (Ubuntu); no sign-in.
#   sh scripts/linux-smoke.sh path/to/dot-music.deb
set -u
DEB="${1:?usage: scripts/linux-smoke.sh <dot-music.deb>}"

mkdir -p smoke
sudo apt-get update -qq
sudo apt-get install -y -qq xvfb xdotool imagemagick pulseaudio dbus-x11 x11-utils openbox \
  gstreamer1.0-tools gstreamer1.0-plugins-good gstreamer1.0-plugins-bad gstreamer1.0-libav > /dev/null
# A bare path would be read as a package name: apt needs it absolute.
sudo apt-get install -y -qq "$(realpath "$DEB")" > /dev/null
command -v dot-music > /dev/null || { echo "the app did not install" > smoke/app.log; exit 1; }

export DISPLAY=:99
Xvfb :99 -screen 0 1280x800x24 > /dev/null 2>&1 &
sleep 2
eval "$(dbus-launch --sh-syntax)"
openbox > /dev/null 2>&1 &
pulseaudio --start --exit-idle-time=-1 || true
pactl load-module module-null-sink sink_name=smoke > /dev/null || true
pactl set-default-sink smoke || true
{ dpkg -s libwebkit2gtk-4.1-0 | grep Version; gst-inspect-1.0 --version | head -2; } > smoke/versions.txt 2>&1

# WebKit's own console and media messages go to the log too.
WEBKIT_DEBUG= G_MESSAGES_DEBUG= dot-music > smoke/app.log 2>&1 &
# The first start on a fresh machine can take a minute: wait for the window, then for the page.
tries=0
until xdotool search --onlyvisible --class dot-music > /dev/null 2>&1 || [ "$tries" -ge 60 ]; do
  tries=$((tries + 1))
  sleep 2
done
echo "window after about $((tries * 2))s" >> smoke/versions.txt
xdotool search --onlyvisible --class dot-music | head -1 | xargs -r -I{} xdotool windowsize {} 1280 800 windowmove {} 0 0 || true
sleep 25

shot() { import -window root "smoke/$1.png"; }
sound() { echo "== $1" >> smoke/audio.txt; pactl list sink-inputs short >> smoke/audio.txt 2>&1 || true; }
click() { xdotool mousemove "$1" "$2" click 1; }

shot 1-home
# A mood tile ("Gym"): a page of songs.
click 390 690
sleep 10
shot 2-mood-page
# Wherever its first song is, one of these lands on a play control or a row.
for point in "420 330" "420 420" "700 480"; do
  set -- $point
  xdotool mousemove "$1" "$2" click --repeat 2 --delay 120 1
  sleep 8
  shot "3-click-$1-$2"
  sound "after $1 $2"
done
sleep 15
shot 4-later
sound "later"
xwininfo -root -tree > smoke/windows.txt 2>&1 || true
pkill dot-music || true
sleep 2
tail -c 30000 smoke/app.log > smoke/app-tail.log || true
