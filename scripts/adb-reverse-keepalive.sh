#!/bin/sh
# Re-adds the USB port forwards the phone needs (Metro 8081, API 4111, web 3810)
# whenever the USB connection drops and clears them.
while true; do
  if [ "$(adb reverse --list 2>/dev/null | grep -c tcp:4111)" = "0" ]; then
    for p in 8081 4111 3810; do adb reverse tcp:$p tcp:$p >/dev/null 2>&1; done
  fi
  sleep 3
done
