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
# The page's Play button, then (in case that did nothing) its first song.
click 594 391
sleep 12
shot 3-after-play
sound "after play"
xdotool mousemove 456 534 click --repeat 2 --delay 120 1
sleep 12
shot 3-after-first-song
sound "after first song"
sleep 15
shot 4-later
sound "later"
xwininfo -root -tree > smoke/windows.txt 2>&1 || true

# A control: the same YouTube embed in Chrome on this machine. If Chrome is refused too, the
# refusal is about this machine (a data-centre address), not about the app's web engine.
mkdir -p control
cat > control/index.html <<'HTML'
<!doctype html><meta name="referrer" content="strict-origin-when-cross-origin"><pre id="out">started</pre>
<div id="a"></div><div id="b"></div>
<script src="https://www.youtube.com/iframe_api"></script>
<script>
  var out = document.getElementById("out");
  function say(text) { out.textContent += "\n" + text; }
  function onYouTubeIframeAPIReady() {
    [["a", "5qm8PH4xAss"], ["b", "dQw4w9WgXcQ"]].forEach(function (pair) {
      new YT.Player(pair[0], { videoId: pair[1], playerVars: { autoplay: 1, mute: 1, origin: location.origin },
        events: {
          onReady: function (e) { say(pair[1] + " ready"); e.target.playVideo(); },
          onError: function (e) { say(pair[1] + " ERROR " + e.data); },
          onStateChange: function (e) { say(pair[1] + " state " + e.data); }
        } });
    });
  }
</script>
HTML
(cd control && python3 -m http.server 8765 > /dev/null 2>&1 &)
sleep 1
if command -v google-chrome > /dev/null; then
  timeout 90 google-chrome --headless=new --no-sandbox --autoplay-policy=no-user-gesture-required \
    --virtual-time-budget=25000 --dump-dom http://127.0.0.1:8765/index.html 2> /dev/null \
    | sed -n '/<pre id="out">/,/<\/pre>/p' > smoke/chrome-control.txt || echo "chrome control failed" > smoke/chrome-control.txt
else
  echo "no chrome on this machine" > smoke/chrome-control.txt
fi
pkill dot-music || true
sleep 2
tail -c 30000 smoke/app.log > smoke/app-tail.log || true
