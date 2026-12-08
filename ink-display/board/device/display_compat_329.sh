#!/bin/sh
# reMarkable board on system 3.29.1.0: start the 3.3 display server inside a 3.11.2.5 userspace.
#
# The 3.3 display binary and the old fbink build crash against 3.29's C library (2.43). They were proven
# on 3.11.2.5 (C library 2.35), so both run in a chroot of a 3.11.2.5 root file system. Only the kernel
# is 3.29's. The root file system is an image file in /home, a bit-for-bit copy of the tablet's 3.11.2.5
# system slot, mounted read-only through a loop device. No system slot is changed.
# Rollback is the native xochitl service: "stop", or the watchdog when the heartbeat is older than 180 s.
#
# The mounts stay until the next reboot: "stop" does not remove them. Every bind is private, so nothing
# mounted or unmounted inside the chroot tree reaches the real /dev, /tmp, /home or /run.
# Do not delete the mount point with rm -r while it is mounted: /home is bound inside it.
#
# Usage: display_compat_329.sh preflight|start|stop|status|battery-ok
set -eu

BASE=/tmp/remarkable-dashboard
SOURCE=/home/root/.local/share/remarkable-dashboard-runtime
OLD_ROOT=$SOURCE/old-display-3.3.2.1666
OLD_XOCHITL=$OLD_ROOT/usr/bin/xochitl
OLD_SHA=131723294ee9230642e0e466acda268509de3b322310a5d4c0fdd5b2b46670c6
LIVE=remarkable-dashboard-live.service
WATCH=remarkable-dashboard-watch.service
DIRECT=remarkable-dashboard-direct.service
ROOT311=${ROOT311:-/tmp/remarkable-root311}
ROOT311_IMG=${ROOT311_IMG:-/home/root/.local/share/remarkable-dashboard-root311/root311.img}
BATTERY_FILE=${DISPLAY_BATTERY:-/sys/class/power_supply/max77818_battery/capacity}
# Lowest battery level (percent) at which the display server may start. 20 until 2026-12-03: the owner
# wants the board to keep drawing as long as possible, and a tablet that dies mid-draw keeps its last picture.
MIN_BATTERY=5

# battery_ok: 0 when the battery level is a number at or above MIN_BATTERY.
battery_ok() {
    level=$(cat "$BATTERY_FILE" 2>/dev/null) || return 1
    case "$level" in "" | *[!0-9]*) return 1 ;; esac
    [ "$level" -ge "$MIN_BATTERY" ]
}

# Mount the 3.11.2.5 root read-only and bind the live directories the display server and fbink need.
mount_root311() {
    mkdir -p "$ROOT311"
    if ! mountpoint -q "$ROOT311"; then
        mount -o loop,ro "$ROOT311_IMG" "$ROOT311"
        mount --make-private "$ROOT311"
    fi
    grep -qx 'REMARKABLE_RELEASE_VERSION=3.11.2.5' "$ROOT311/usr/share/remarkable/update.conf"
    grep -qx '20240312133500' "$ROOT311/etc/version"
    for d in dev proc sys tmp home run; do
        if ! mountpoint -q "$ROOT311/$d"; then
            mount --bind "/$d" "$ROOT311/$d"
            mount --make-private "$ROOT311/$d"
        fi
    done
    # The display server and fbink share the frame buffer through /dev/shm.
    if ! mountpoint -q "$ROOT311/dev/shm"; then
        mount --bind /dev/shm "$ROOT311/dev/shm"
        mount --make-private "$ROOT311/dev/shm"
    fi
}

preflight() {
    [ "$(cat /sys/devices/soc0/machine)" = 'reMarkable 2.0' ]
    grep -qx 'REMARKABLE_RELEASE_VERSION=3.29.1.0' /usr/share/remarkable/update.conf
    grep -qx '20261028104944' /etc/version
    [ -f "$ROOT311_IMG" ]
    mount_root311
    battery_ok
    [ -f "$OLD_ROOT/SHA256SUMS" ]
    (cd "$OLD_ROOT" && sha256sum -c SHA256SUMS >/dev/null)
    grep -qx 'REMARKABLE_RELEASE_VERSION=3.3.2.1666' "$OLD_ROOT/usr/share/remarkable/update.conf"
    [ "$(sha256sum "$OLD_XOCHITL" | awk '{print $1}')" = "$OLD_SHA" ]
    for name in device_display.sh fbink librm2fb_server.so.1.0.1 librm2fb_client.so.1.0.1; do
        [ -f "$BASE/$name" ]
    done
    trace=$(chroot "$ROOT311" /usr/bin/env LD_TRACE_LOADED_OBJECTS=1 \
        LD_LIBRARY_PATH="$OLD_ROOT/usr/lib" \
        LD_PRELOAD="$BASE/librm2fb_server.so.1.0.1" \
        "$OLD_XOCHITL" 2>&1)
    ! printf '%s\n' "$trace" | grep -q '=> not found'
}

restore() {
    sh "$BASE/device_display.sh" stop
    rm -f "$BASE/rm2fb.conf"
}

start() {
    preflight
    systemctl is-active --quiet xochitl.service
    if systemctl is-active --quiet "$LIVE" || systemctl is-active --quiet "$DIRECT"; then
        echo 'Dashboard display is already active' >&2
        exit 1
    fi
    systemctl reset-failed "$LIVE" "$WATCH" 2>/dev/null || true
    # The display server reads /etc/version to pick its addresses. Inside the chroot that is the
    # 3.11.2.5 build date; this entry maps it to the addresses of the 3.3 binary.
    cat > "$BASE/rm2fb.conf" <<'EOF'
!20240312133500
update addr 0x5583c8
updateType str QRect
create addr 0x55b504
shutdown addr 0x55b494
wait addr 0x55a39c
getInstance addr 0x54eeac
notify addr 0x558464
waveformClass str EPFramebuffer::Waveform
remapWave2to5 str 1
EOF
    chmod 600 "$BASE/rm2fb.conf"
    touch "$BASE/heartbeat"
    systemd-run --unit=remarkable-dashboard-watch /bin/sh "$BASE/device_display.sh" watchdog
    armed=1
    trap '[ "$armed" -eq 0 ] || restore' EXIT HUP INT TERM
    systemctl stop xochitl.service
    systemd-run --unit=remarkable-dashboard-live \
        /usr/sbin/chroot "$ROOT311" /bin/sh -c \
        "cd '$BASE' && LD_PRELOAD='$BASE/librm2fb_server.so.1.0.1' LD_LIBRARY_PATH='$OLD_ROOT/usr/lib' exec '$OLD_XOCHITL'"
    sleep 2
    systemctl is-active --quiet "$LIVE"
    armed=0
    trap - EXIT HUP INT TERM
}

case "${1:-}" in
    preflight) preflight ;;
    battery-ok) battery_ok ;;
    start) start ;;
    stop) restore ;;
    status)
        systemctl is-active xochitl.service "$LIVE" "$WATCH" 2>/dev/null || true
        mountpoint -q "$ROOT311" && echo "3.11.2.5 root mounted at $ROOT311" || echo "3.11.2.5 root not mounted"
        ;;
    *) echo 'Usage: display_compat_329.sh preflight|start|stop|status|battery-ok' >&2; exit 2 ;;
esac
