#!/bin/bash
# Double-click me. Then drop interview videos into the "inbox" folder that opens.
# Finished videos appear in "out/<video name>/" and open automatically.
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
[ -f "$HOME/.bash_profile" ] && source "$HOME/.bash_profile"
[ -f "$HOME/.zprofile" ] && source "$HOME/.zprofile"
mkdir -p inbox
clear
echo "🏉  Winner Stays On — automatic editor"
echo
echo "  1. Drop interview videos into the inbox folder (it just opened)."
echo "     Separate audio? Drop it in too, with the same name as the video."
echo "  2. Each one is transcribed, edited and rendered in 16:9 and 9:16."
echo "  3. When a video is ready you'll get a notification and the folder opens."
echo
echo "  Keep this window open while it works. Close it to stop."
echo
open inbox
npm run watch
