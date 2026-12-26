#!/bin/zsh
set -eu
cd "${0:A:h}"
print "TM-L100 · Android tablet test"
print "Connect one unlocked tablet by USB and allow USB debugging on this Mac."
print "Join the same private Wi-Fi on both devices. Keep the USB cable connected."
exec "./Start TM-L100.command" --usb "$@"
