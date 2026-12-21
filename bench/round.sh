#!/bin/bash
# round.sh <folder with the code> <script> <seconds> : a fresh copy of the same desk, a cold disk, a capped disk.
set -e
rm -rf "$RUNNER_TEMP/desk"; cp -r "$RUNNER_TEMP/same" "$RUNNER_TEMP/desk"
sync; echo 3 | sudo tee /proc/sys/vm/drop_caches >/dev/null
MM=$(stat -c %Hd:%Ld "$RUNNER_TEMP"); SYS=$(readlink -f /sys/dev/block/$MM); [ -f "$SYS/partition" ] && SYS=$(dirname "$SYS")
DEV=$(basename "$SYS"); test -b "/dev/$DEV"; cd "$1"
sudo timeout 700 systemd-run --scope -q -p MemoryMax=900M -p "IOReadIOPSMax=/dev/$DEV $READS" -p "IOReadBandwidthMax=/dev/$DEV 40M" bash -c 'M=/sys/fs/cgroup$(cut -d: -f3 /proc/self/cgroup)/io.max; grep -q riops='$READS' $M || exit 9; exec env NODE_ENV=production CI=1 "$0" "$1" "$2" "$3"' "$(which node)" "bench/$2" "$RUNNER_TEMP/desk" "$3"
sudo chown -R "$(id -u)" "$RUNNER_TEMP/desk"
