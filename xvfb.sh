#!/bin/sh
# Disposable Linux container only. Exercise submit and cancel on a new X server.
set -eu
test -f kde/build/ncp-kde.so
for desktop in GNOME KDE Xfce; do
  echo "$desktop"
  XDG_CURRENT_DESKTOP="$desktop" xvfb-run -a dbus-run-session -- timeout 15 sh -eu -c '
    NCP_TEST_XVFB=1 node --test linux.test.mjs &
    pid=$!
    focus() {
      window=$(xdotool search --sync --onlyvisible --name "^Credentials for Test Application$" | tail -1)
      xdotool windowfocus --sync "$window"
      sleep 0.15
    }
    focus
    if [ "$XDG_CURRENT_DESKTOP" = GNOME ]; then
      xdotool key a b c Return
      sleep 0.45
      focus
      xdotool key x y z Return
    else
      xdotool key a b c Tab x y z Return
    fi
    sleep 0.3
    focus
    if [ "$XDG_CURRENT_DESKTOP" = GNOME ]; then
      xdotool key a b c Return
      sleep 0.45
      focus
    fi
    xdotool key Escape
    sleep 0.3
    focus
    if [ "$XDG_CURRENT_DESKTOP" = GNOME ]; then
      xdotool key d e f Return
      sleep 0.45
      focus
      xdotool key u v w Return
    else
      xdotool key d e f Tab u v w Return
    fi
    wait "$pid"
  '
done
