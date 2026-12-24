#!/system/bin/sh
# Embedded root daemon launcher + self-healing guard for com.rootsh.manager.
# Invoked as uid 0 by kgroot with KG_CMD set by RootBridge.boot().
# Self-contained: /system/bin only, no Termux dependency.
set -u
DIR="${0%/*}"
STATE=/data/local/tmp/.rootsh
SOCK="$STATE/rootd.sock"
PIDF="$STATE/rootd.pid"
GUARDPID="$STATE/rootpack-guard.pid"
ROOTD="$DIR/rootd"
CLOSEFDS="$DIR/closefds"
PING="$DIR/sockping"
LOG="$STATE/rootpack-guard.log"
mkdir -p "$STATE" 2>/dev/null

if [ "${1:-}" != "--loop" ]; then
    # Detach the supervisor so the kgroot worker can exit cleanly.
    MGR_UID="${1:-10560}"
    MGR_PKG="${2:-com.rootsh.manager}"
    setsid nohup "$0" --loop "$MGR_UID" "$MGR_PKG" </dev/null >"$LOG" 2>&1 &
    echo "boot.sh detached pid=$!"
    exit 0
fi

MGR_UID="${2:-10560}"
MGR_PKG="${3:-com.rootsh.manager}"
echo "boot.sh up pid=$$ uid=$(id -u) mgr=$MGR_UID/$MGR_PKG" >> "$LOG"

# Single-instance check: do not stack guards.
if [ -f "$GUARDPID" ]; then
    OLD="$(cat "$GUARDPID" 2>/dev/null)"
    if [ -n "$OLD" ] && kill -0 "$OLD" 2>/dev/null; then
        echo "guard already running pid=$OLD" >> "$LOG"
        exit 0
    fi
fi
echo $$ > "$GUARDPID"
pkill -9 -f '[r]ootd-guard.sh' 2>/dev/null

start_daemon() {
    # Kill every stale rootd and any Termux-side guard so only one supervisor
    # and one listener exist. pkill -x matches comm only, never this shell.
    pkill -9 -x rootd 2>/dev/null
    pkill -9 -x rootd-guard.sh 2>/dev/null
    pkill -9 -f '[r]ootd-guard.sh' 2>/dev/null
    sleep 0.4
    rm -f "$SOCK" "$PIDF" "$STATE/guard.pid"
    ROOTSH_FOREGROUND=1 ROOTSH_MANAGER_UID="$MGR_UID" ROOTSH_MANAGER_PKG="$MGR_PKG" \
        nohup "$CLOSEFDS" "$ROOTD" </dev/null >"$STATE/rootd.start.log" 2>&1 &
    echo $! > "$PIDF"
    i=0
    while [ "$i" -lt 8 ]; do
        if [ -x "$PING" ] && "$PING" "$SOCK"; then
            echo "daemon online pid=$(cat "$PIDF")" >> "$LOG"
            return 0
        fi
        i=$((i+1))
        sleep 0.5
    done
    echo "daemon start waited (pid=$(cat "$PIDF" 2>/dev/null))" >> "$LOG"
    return 1
}

while :; do
    P="$(cat "$PIDF" 2>/dev/null)"
    if [ -z "$P" ] || ! kill -0 "$P" 2>/dev/null || [ ! -S "$SOCK" ] || ! "$PING" "$SOCK"; then
        echo "daemon down, restarting" >> "$LOG"
        start_daemon
    fi
    sleep 3
done
