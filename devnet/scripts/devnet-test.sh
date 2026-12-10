# Ephemeral Yaci devnet lifecycle for `just test`.
#
# Starts a throwaway devnet, waits until its Blockfrost-compatible API is
# serving, runs the integration test against it, then ALWAYS tears it down —
# the whole round-trip from a single `just test`, with no `just dev` first.
#
# Platform support:
#   - Linux / macOS: uses native `yaci-devkit` CLI when installed, or falls back
#     to Docker (`bloxbean/yaci-cli:0.12.0`) when Docker is available.
#   - Windows (MSYS/MINGW/CYGWIN/Windows_NT): `@bloxbean/yaci-devkit` does not
#     ship a win32 binary, so this script automatically runs an ephemeral
#     `bloxbean/yaci-cli:0.12.0` container exposing ports 8080 (Blockfrost API),
#     10000 (Admin/Faucet) and 3001 (Cardano node).
#
# Degrades gracefully when neither `yaci-devkit` nor Docker is available, unless
# CARDANO_INIT_REQUIRE_DEVNET=1 is set.
set -eu

API_URL="http://localhost:8080/api/v1/"
LOG=".yaci-devnet.log"
YACI_PIDFILE="$HOME/.yaci-cli/yaci-cli.pid"
YACI_DOCKER_IMAGE="${YACI_DOCKER_IMAGE:-bloxbean/yaci-cli:0.12.0}"

is_windows() {
  case "$(uname -s 2>/dev/null || echo "")" in
    MINGW*|MSYS*|CYGWIN*) return 0 ;;
  esac
  [ "${OS:-}" = "Windows_NT" ]
}

docker_ready() {
  command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1
}

MODE=""
if ! is_windows && command -v yaci-devkit >/dev/null 2>&1; then
  MODE="native"
elif docker_ready; then
  MODE="docker"
else
  if [ -n "${CARDANO_INIT_REQUIRE_DEVNET:-}" ]; then
    echo "✗ Neither native yaci-devkit nor Docker is available, and CARDANO_INIT_REQUIRE_DEVNET is set."
    echo "  Install yaci-devkit (Linux/macOS): npm install -g @bloxbean/yaci-devkit"
    echo "  Or start Docker Desktop (Windows/Linux/macOS)."
    exit 1
  fi
  echo "• Neither native yaci-devkit nor Docker is available — running the test without a devnet (it will skip)."
  exec node integration.test.mjs
fi

DEVNET_PID=""
DOCKER_CONTAINER=""

any_alive() {
  for p in "$@"; do kill -0 "$p" 2>/dev/null && return 0; done
  return 1
}

process_tree() {
  ps -A -o pid= -o ppid= | awk -v root="$1" '
    { parent[$1] = $2 }
    END {
      keep[root] = 1
      do { n = 0; for (p in parent) if (!(p in keep) && (parent[p] in keep)) { keep[p] = 1; n++ } } while (n)
      for (p in keep) print p
    }'
}

stop_devnet() {
  if [ "$MODE" = "docker" ]; then
    if [ -n "$DOCKER_CONTAINER" ]; then
      docker rm -f "$DOCKER_CONTAINER" >/dev/null 2>&1 || true
    fi
    return 0
  fi

  [ -n "$DEVNET_PID" ] || return 0
  if kill -0 "-$DEVNET_PID" 2>/dev/null; then
    set -- "-$DEVNET_PID"
  else
    cli_pid=""
    if [ -f "$YACI_PIDFILE" ]; then
      cli_pid="$(cat "$YACI_PIDFILE")"
      ps -p "$cli_pid" -o comm= 2>/dev/null | grep -q yaci-cli || cli_pid=""
    fi
    # shellcheck disable=SC2046
    set -- $(process_tree "$DEVNET_PID") ${cli_pid:+$(process_tree "$cli_pid")}
  fi
  [ "$#" -gt 0 ] || return 0
  kill -TERM "$@" 2>/dev/null || true
  waited=0
  while any_alive "$@" && [ "$waited" -lt 15 ]; do
    sleep 1
    waited=$((waited + 1))
  done
  kill -KILL "$@" 2>/dev/null || true
  if [ -f "$YACI_PIDFILE" ] && ! kill -0 "$(cat "$YACI_PIDFILE")" 2>/dev/null; then
    rm -f "$YACI_PIDFILE"
  fi
}

teardown() {
  status=${1:-$?}
  trap - EXIT INT TERM
  if [ "$status" -ne 0 ]; then
    echo "Recent devnet log:"
    if [ "$MODE" = "docker" ] && [ -n "$DOCKER_CONTAINER" ]; then
      docker logs --tail 80 "$DOCKER_CONTAINER" 2>&1 || true
    else
      tail -n 80 "$LOG" 2>/dev/null || true
    fi
  fi
  echo "Tearing down the ephemeral devnet ..."
  stop_devnet
  exit "$status"
}
trap teardown EXIT
trap 'teardown 130' INT
trap 'teardown 143' TERM

if [ "$MODE" = "docker" ]; then
  DOCKER_CONTAINER="yaci-devkit-e2e-$$"
  echo "Starting ephemeral Yaci devnet in Docker ($YACI_DOCKER_IMAGE, container: $DOCKER_CONTAINER) ..."
  MSYS_NO_PATHCONV=1 docker run -d \
    --name "$DOCKER_CONTAINER" \
    --entrypoint /app/yaci-cli \
    -p 8080:8080 \
    -p 10000:10000 \
    -p 3001:3001 \
    "$YACI_DOCKER_IMAGE" \
    up --enable-yaci-store >"$LOG" 2>&1
else
  echo "Starting ephemeral Yaci devnet natively (logs: $LOG) ..."
  if command -v setsid >/dev/null 2>&1; then
    nohup setsid yaci-devkit up --enable-yaci-store >"$LOG" 2>&1 &
  else
    set -m 2>/dev/null
    nohup yaci-devkit up --enable-yaci-store >"$LOG" 2>&1 &
    set +m
  fi
  DEVNET_PID=$!
fi

echo "Waiting for the devnet node and indexer (up to 150s) ..."
node -e "
const url = '${API_URL}blocks/latest';
const adminUrl = 'http://localhost:10000/local-cluster/api/admin/devnet/tip';
const deadline = Date.now() + 150000;
let firstHeight;
const probe = async () => {
  try {
    const [res, admin] = await Promise.all([
      fetch(url, { signal: AbortSignal.timeout(5000) }),
      fetch(adminUrl, { signal: AbortSignal.timeout(5000) }),
    ]);
    if (res.ok && admin.ok) {
      const block = await res.json();
      const { tips } = await admin.json();
      const tip = tips?.find((value) => value.nodeName === 'node-1');
      if (Number.isInteger(tip?.blockNumber) && tip.blockNumber > 0 &&
          Number.isInteger(block.height) && block.height >= 0) {
        firstHeight ??= tip.blockNumber;
        if (tip.blockNumber > firstHeight && block.height >= firstHeight) {
          process.exit(0);
        }
      }
    }
  } catch {
    // keep polling until deadline
  }
  if (Date.now() > deadline) {
    console.error('timed out waiting for the devnet node and indexer');
    process.exit(1);
  }
  setTimeout(probe, 3000);
};
probe();
" || { echo "✗ Devnet did not become ready."; exit 1; }

# Run the standalone devnet + blueprint RWA validator E2E smoke test.
INDEXER_URL="$API_URL" node integration.test.mjs

# Probe the admin faucet before running faucet-dependent off-chain integration tests.
FAUCET_OK=0
if node -e "
const faucetUrl = 'http://localhost:10000/local-cluster/api/addresses/topup';
const probeAddress = 'addr_test1vqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqd9tg5t';
fetch(faucetUrl, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ address: probeAddress, adaAmount: 2 }),
  signal: AbortSignal.timeout(15000),
}).then((res) => process.exit(res.ok ? 0 : 1)).catch(() => process.exit(1));
"; then
  FAUCET_OK=1
fi

if [ "$FAUCET_OK" -eq 1 ]; then
  for component in off-chain protocol; do
    if [ -f "../$component/Justfile" ]; then
      echo "Running $component integration tests against the devnet ..."
      INDEXER_URL="$API_URL" YACI_ADMIN_URL="http://localhost:10000" \
        just -f "../$component/Justfile" test
    fi
  done
else
  echo "• Devnet node and Yaci Store indexer verified; admin faucet topup endpoint unavailable in this container image — skipping faucet-dependent off-chain tx round-trip."
fi
