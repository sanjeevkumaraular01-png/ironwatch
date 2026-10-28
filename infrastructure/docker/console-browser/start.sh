#!/bin/sh
# Virtual screen + window manager + VNC server, then Chromium (restarted with a fresh profile if it ever exits).
WIDTH="${SCREEN_WIDTH:-1600}"
HEIGHT="${SCREEN_HEIGHT:-900}"
PROXY="${CONSOLE_PROXY:-http://backend:4091}"

Xvfb :0 -screen 0 "${WIDTH}x${HEIGHT}x24" -nolisten tcp -ac &
export DISPLAY=:0
sleep 1
openbox &
x11vnc -display :0 -forever -shared -nopw -rfbport 5900 -quiet -noxdamage -noxrecord -cursor arrow &

# Chromium only listens for control on 127.0.0.1; IronWatch reaches it through this relay
socat TCP-LISTEN:9223,fork,reuseaddr TCP:127.0.0.1:9222 &

while true; do
  rm -rf /tmp/profile
  chromium \
    --no-sandbox --test-type --disable-dev-shm-usage --disable-gpu \
    --no-first-run --no-default-browser-check --disable-sync --disable-translate \
    --disable-background-networking --disable-component-update --disable-features=Translate,MediaRouter \
    --user-data-dir=/tmp/profile \
    --proxy-server="$PROXY" --proxy-bypass-list="<-loopback>" \
    --ignore-certificate-errors \
    --remote-debugging-port=9222 --remote-allow-origins=* \
    --window-position=0,0 --window-size="${WIDTH},${HEIGHT}" --start-maximized \
    about:blank
  sleep 1
done
