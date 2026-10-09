#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUNTIME_DIR="$ROOT_DIR/.runtime"
PID_FILE="$RUNTIME_DIR/web-service.pid"
LOG_FILE="$RUNTIME_DIR/web-service.log"
PYTHON_BIN="${PYTHON_BIN:-$ROOT_DIR/.venv/bin/python}"
BASE_URL="${BASE_URL:-http://127.0.0.1:8000}"
START_TIMEOUT="${START_TIMEOUT:-30}"

usage() {
  cat <<'EOF'
Usage: scripts/web-service.sh {start|stop|restart|status|logs}

Commands:
  start    Start the FastAPI service if it is not already running
  stop     Stop only the process recorded by this project's PID file
  restart  Stop and start the project service
  status   Show process and HTTP health status
  logs     Show the service log (use -f to follow)

Optional environment overrides: PYTHON_BIN, BASE_URL, START_TIMEOUT
EOF
}

read_pid() {
  [[ -f "$PID_FILE" ]] || return 1
  local pid
  pid="$(<"$PID_FILE")"
  [[ "$pid" =~ ^[0-9]+$ ]] || return 2
  printf '%s\n' "$pid"
}

process_command() {
  ps -p "$1" -o command= 2>/dev/null || true
}

is_managed_process() {
  local pid="$1" command
  kill -0 "$pid" 2>/dev/null || return 1
  command="$(process_command "$pid")"
  [[ "$command" == *"$ROOT_DIR"* && "$command" == *"-m deepagent_app.web"* ]]
}

http_ready() {
  curl --silent --show-error --fail --max-time 2 "$BASE_URL/" -o /dev/null 2>/dev/null
}

wait_for_stop() {
  local pid="$1" attempt
  for ((attempt = 0; attempt < 15; attempt++)); do
    kill -0 "$pid" 2>/dev/null || return 0
    sleep 1
  done
  return 1
}

stop_service() {
  local pid
  if [[ ! -f "$PID_FILE" ]]; then
    if http_ready; then
      echo "A service responds at $BASE_URL, but it is not managed by this script; refusing to stop an unknown process." >&2
      return 1
    fi
    echo "Service is already stopped (no project PID file)."
    return 0
  fi
  if ! pid="$(read_pid)"; then
    echo "Invalid PID file: $PID_FILE" >&2
    return 1
  fi

  if ! kill -0 "$pid" 2>/dev/null; then
    rm -f "$PID_FILE"
    echo "Removed stale PID file; service was not running."
    return 0
  fi
  if ! is_managed_process "$pid"; then
    echo "PID $pid is not this project's FastAPI process; refusing to terminate it." >&2
    return 1
  fi

  kill -TERM "$pid"
  if ! wait_for_stop "$pid"; then
    echo "PID $pid did not stop within 15 seconds; it was not force-killed." >&2
    return 1
  fi
  rm -f "$PID_FILE"
  echo "Stopped FastAPI (PID $pid)."
}

start_service() {
  local pid attempt
  mkdir -p "$RUNTIME_DIR"
  if [[ -f "$PID_FILE" ]]; then
    if ! pid="$(read_pid)"; then
      echo "Invalid PID file: $PID_FILE" >&2
      return 1
    fi
    if is_managed_process "$pid"; then
      echo "FastAPI is already running (PID $pid)."
      return 0
    fi
    if kill -0 "$pid" 2>/dev/null; then
      echo "PID $pid belongs to a different process; refusing to overwrite the PID file." >&2
      return 1
    fi
    rm -f "$PID_FILE"
  fi

  if http_ready; then
    echo "A service already responds at $BASE_URL but is not managed by this script; refusing to start a duplicate." >&2
    return 1
  fi
  if [[ ! -x "$PYTHON_BIN" ]]; then
    echo "Python executable not found or not executable: $PYTHON_BIN" >&2
    return 1
  fi
  if [[ ! -f "$ROOT_DIR/deepagent_app/web.py" ]]; then
    echo "FastAPI entrypoint not found under $ROOT_DIR" >&2
    return 1
  fi

  cd "$ROOT_DIR"
  nohup "$PYTHON_BIN" -m deepagent_app.web >> "$LOG_FILE" 2>&1 < /dev/null &
  pid=$!
  printf '%s\n' "$pid" > "$PID_FILE"

  for ((attempt = 0; attempt < START_TIMEOUT; attempt++)); do
    if http_ready; then
      echo "FastAPI is ready at $BASE_URL (PID $pid)."
      return 0
    fi
    if ! is_managed_process "$pid"; then
      rm -f "$PID_FILE"
      echo "FastAPI exited during startup. Recent log output:" >&2
      tail -40 "$LOG_FILE" >&2 || true
      return 1
    fi
    sleep 1
  done

  echo "FastAPI did not become ready within ${START_TIMEOUT}s. Recent log output:" >&2
  tail -40 "$LOG_FILE" >&2 || true
  stop_service || true
  return 1
}

status_service() {
  local pid
  if [[ -f "$PID_FILE" ]]; then
    if ! pid="$(read_pid)"; then
      echo "Invalid PID file: $PID_FILE" >&2
      return 1
    fi
    if is_managed_process "$pid"; then
      if http_ready; then
        echo "FastAPI is running and healthy at $BASE_URL (PID $pid)."
        return 0
      fi
      echo "FastAPI process exists (PID $pid), but $BASE_URL is not healthy." >&2
      return 1
    fi
    if kill -0 "$pid" 2>/dev/null; then
      echo "PID $pid is not this project's FastAPI process." >&2
      return 1
    fi
    echo "Stale PID file; run 'scripts/web-service.sh start' to clean it up." >&2
    return 1
  fi
  if http_ready; then
    echo "A service responds at $BASE_URL but is not managed by this script."
    return 0
  fi
  echo "FastAPI is stopped."
  return 1
}

command="${1:-}"
case "$command" in
  start) start_service ;;
  stop) stop_service ;;
  restart) stop_service && start_service ;;
  status) status_service ;;
  logs)
    if [[ "${2:-}" == "-f" ]]; then
      touch "$LOG_FILE"
      tail -f "$LOG_FILE"
    else
      tail -80 "$LOG_FILE"
    fi
    ;;
  -h|--help|help) usage ;;
  *) usage >&2; exit 2 ;;
esac
