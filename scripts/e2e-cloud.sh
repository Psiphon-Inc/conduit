#!/usr/bin/env bash
#
# Build Conduit E2E binaries and run Maestro Cloud.
#
# Outputs:
#   conduit-e2e-real.apk
#   conduit-e2e-mock.apk
#   conduit-sim.zip
#
# Maestro Cloud credentials: the API key comes from
# CONDUIT_MAESTRO_CLOUD_API_KEY (preferred) or MAESTRO_CLOUD_API_KEY, the
# project ID from CONDUIT_MAESTRO_CLOUD_PROJECT_ID or MAESTRO_CLOUD_PROJECT_ID.
# The Maestro CLI copies every MAESTRO_* environment variable into the flows'
# env, where Maestro Cloud records it with each run. So the script reads both
# into unexported shell variables, unsets the MAESTRO_* originals (and any
# other MAESTRO_* variable that looks like a secret) before running anything,
# and passes them only as `--api-key` / `--project-id`. Flows receive only
# the `-e` values passed below (TEST_ALIAS_PREFIX and the tour switches),
# the `env:` defaults in maestro/config.yaml and the flows' own headers, and
# the variables Maestro itself adds. scripts/e2e-cloud.test.js checks this
# with a stub `maestro`. The key is never echoed, and xtrace is
# switched off so `bash -x` can't print it.
set -euo pipefail
{ set +x; } 2>/dev/null

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$PROJECT_DIR"

APK_REAL_OUT="$PROJECT_DIR/conduit-e2e-real.apk"
APK_MOCK_OUT="$PROJECT_DIR/conduit-e2e-mock.apk"
IOS_ZIP_OUT="$PROJECT_DIR/conduit-sim.zip"
MAESTRO_DIR="$PROJECT_DIR/maestro"

cloud_api_key="${CONDUIT_MAESTRO_CLOUD_API_KEY:-${MAESTRO_CLOUD_API_KEY:-}}"
cloud_project_id="${CONDUIT_MAESTRO_CLOUD_PROJECT_ID:-${MAESTRO_CLOUD_PROJECT_ID:-}}"
clerk_secret_key="${CONDUIT_E2E_CLERK_SECRET_KEY:-${E2E_CLERK_SECRET_KEY:-}}"
clerk_email_domain="${CONDUIT_E2E_CLERK_EMAIL_DOMAIN:-${E2E_CLERK_EMAIL_DOMAIN:-}}"
clerk_api_base_url="${CONDUIT_E2E_CLERK_API_BASE_URL:-}"
unset CONDUIT_MAESTRO_CLOUD_API_KEY MAESTRO_CLOUD_API_KEY \
  CONDUIT_MAESTRO_CLOUD_PROJECT_ID MAESTRO_CLOUD_PROJECT_ID \
  CONDUIT_E2E_CLERK_SECRET_KEY E2E_CLERK_SECRET_KEY \
  CONDUIT_E2E_CLERK_EMAIL_DOMAIN E2E_CLERK_EMAIL_DOMAIN \
  CONDUIT_E2E_CLERK_API_BASE_URL
# Any other MAESTRO_* or Clerk secret would reach the flows the same way.
for env_var in $(compgen -e); do
  case "$env_var" in
    MAESTRO_*KEY*|MAESTRO_*TOKEN*|MAESTRO_*SECRET*|MAESTRO_*PASSWORD*|*CLERK_SECRET*) unset "$env_var" ;;
  esac
done
unset env_var
IOS_DEVICE_MODEL="${IOS_DEVICE_MODEL:-iPhone-16-Pro}"
IOS_DEVICE_OS="${IOS_DEVICE_OS:-iOS-26-2}"

DO_ANDROID=true
DO_IOS=true
SKIP_BUILD=false
RUN_DESTRUCTIVE=false

usage() {
  cat <<EOF
Build Conduit E2E binaries and run Maestro Cloud.

Outputs:
  conduit-e2e-real.apk
  conduit-e2e-mock.apk
  conduit-sim.zip

Usage: $0 [--android|--android-real|--android-mock|--ios] [--skip-build] [--destructive]

Each Android suite includes the screenshot tour alongside the existing flows
in the same Cloud upload, as one flow per skin and section
(maestro/tour/sections/*.yaml) so that no flow nears Maestro Cloud's
20-minute limit. The two Cloud sections per skin each sign in with a
disposable dev test account, buy a Test Store plan and delete the account
at the end. TOUR_SKIP_PURCHASE, TOUR_KEEP_ACCOUNT and TOUR_SKIN are passed
on to the tour when set in the environment.

Each Maestro Cloud call waits up to CONDUIT_CLOUD_WAIT_MINUTES (default 180)
for its flows and fails if they haven't finished by then.
EOF
}

DO_ANDROID_REAL=true
DO_ANDROID_MOCK=false

for arg in "$@"; do
  case "$arg" in
    --android)       DO_ANDROID=true; DO_IOS=false; DO_ANDROID_REAL=true; DO_ANDROID_MOCK=false ;;
    --android-real)  DO_ANDROID=true; DO_IOS=false; DO_ANDROID_REAL=true; DO_ANDROID_MOCK=false ;;
    --android-mock)  DO_ANDROID=true; DO_IOS=false; DO_ANDROID_REAL=false; DO_ANDROID_MOCK=true ;;
    --ios)           DO_IOS=true; DO_ANDROID=false ;;
    --skip-build)    SKIP_BUILD=true ;;
    --destructive)   RUN_DESTRUCTIVE=true ;;
    -h|--help)       usage; exit 0 ;;
    *) echo "Unknown arg: $arg" >&2; exit 2 ;;
  esac
done

# How long each `maestro cloud` call waits for its flows (minutes). Not a
# MAESTRO_* name: those reach the flows' env.
cloud_wait_minutes="${CONDUIT_CLOUD_WAIT_MINUTES:-180}"
case "$cloud_wait_minutes" in
  ''|*[!0-9]*|0) echo "CONDUIT_CLOUD_WAIT_MINUTES must be a positive number of minutes, got '$cloud_wait_minutes'" >&2; exit 2 ;;
esac
# A day at most: anything longer is a typo, not a run.
if [ "${#cloud_wait_minutes}" -gt 4 ] || [ "$cloud_wait_minutes" -gt 1440 ]; then
  echo "CONDUIT_CLOUD_WAIT_MINUTES must be at most 1440 (one day), got '$cloud_wait_minutes'" >&2
  exit 2
fi

# Checked after the arguments, so `--help` works without credentials.
[ -n "$cloud_project_id" ] || { echo "Missing Maestro Cloud project ID (set CONDUIT_MAESTRO_CLOUD_PROJECT_ID or MAESTRO_CLOUD_PROJECT_ID)" >&2; exit 1; }
[ -n "$cloud_api_key" ] || { echo "Missing Maestro Cloud API key (set CONDUIT_MAESTRO_CLOUD_API_KEY or MAESTRO_CLOUD_API_KEY)" >&2; exit 1; }
if [ -n "$clerk_secret_key" ] && [ -z "$clerk_email_domain" ]; then
  echo "Missing E2E Clerk email domain (set CONDUIT_E2E_CLERK_EMAIL_DOMAIN or E2E_CLERK_EMAIL_DOMAIN)" >&2
  exit 1
fi
if [ -z "$clerk_secret_key" ] && [ -n "$clerk_email_domain" ]; then
  echo "Missing E2E Clerk secret key (set CONDUIT_E2E_CLERK_SECRET_KEY or E2E_CLERK_SECRET_KEY)" >&2
  exit 1
fi

log() { printf '\n\033[1;36m==> %s\033[0m\n' "$1"; }

run_cloud_with_retry() {
  local platform="$1"
  shift

  local attempts=2
  local attempt=1
  local rc=0

  while [ "$attempt" -le "$attempts" ]; do
    local tmp_log
    tmp_log="$(mktemp)"

    rc=0
    # The key goes only to the CLI option; nothing here prints the arguments.
    # `--timeout` is a hidden option of the Maestro CLI (minutes to wait for
    # the flows, default 60). A release run queues more flows than Cloud runs
    # at once, so it can need much longer. A wait that times out still fails
    # the command (the CLI's hidden `--fail-on-timeout` defaults to on; it is
    # not passed, since a boolean flag must not be toggled by accident).
    maestro cloud --api-key "$cloud_api_key" \
      --timeout "$cloud_wait_minutes" \
      "$@" >"$tmp_log" 2>&1 || rc=$?
    cat "$tmp_log"
    if [ "$rc" -eq 0 ]; then
      rm -f "$tmp_log"
      return 0
    fi

    # Only a transient status-fetch failure is retried. A retry uploads
    # again, so it can duplicate a run whose upload had already been
    # accepted; a wait timeout ("Waiting for flows to complete has timed
    # out") is never retried, since the flows are still queued or running.
    if [ "$attempt" -lt "$attempts" ] \
      && ! grep -q "Waiting for flows to complete has timed out" "$tmp_log" \
      && grep -q "Failed to fetch the status of an upload" "$tmp_log"; then
      log "Maestro Cloud transient status-fetch failure on $platform (attempt $attempt/$attempts), retrying..."
      rm -f "$tmp_log"
      sleep 8
      attempt=$((attempt + 1))
      continue
    fi

    rm -f "$tmp_log"
    return "$rc"
  done

  return "$rc"
}

test_alias_prefix() {
  local suffix="$1"
  local ci_suffix="${CI_JOB_ID:-}"
  printf '%s%s%s' "${TEST_ALIAS_PREFIX:-qa}" "$suffix" "$ci_suffix"
}

# Tour switches (maestro/tour/tour.yaml) passed on when set, e.g.
# TOUR_SKIP_PURCHASE=1 for a run that must not buy a plan.
TOUR_ENV_ARGS=()
for tour_var in TOUR_SKIP_PURCHASE TOUR_KEEP_ACCOUNT TOUR_SKIN; do
  if [ -n "${!tour_var:-}" ]; then
    TOUR_ENV_ARGS+=(-e "$tour_var=${!tour_var}")
  fi
done

LOG_DIR="${TMPDIR:-/tmp}/conduit-e2e-cloud"
mkdir -p "$LOG_DIR"

# The tour runs as independent sections (one flow per skin and section);
# maestro/tour/tour.yaml runs the same sections in order for device runs.
# Sections the tour switches turn into no-ops are not uploaded: those of the
# other skin with TOUR_SKIN, and the active-Cloud sections (they need a
# purchase) with TOUR_SKIP_PURCHASE=1. Other values are left to the flows,
# which reject them with a clear message.
tour_skin="$(printf '%s' "${TOUR_SKIN:-}" | tr -d '[:space:]')"
tour_skip_purchase="$(printf '%s' "${TOUR_SKIP_PURCHASE:-}" | tr -d '[:space:]')"
TOUR_SECTION_FLOWS=()
tour_sections_total=0
for tour_flow in "$MAESTRO_DIR"/tour/sections/*.yaml; do
  tour_sections_total=$((tour_sections_total + 1))
  tour_name="$(basename "$tour_flow" .yaml)"
  case "$tour_skin" in
    current) case "$tour_name" in current-*) ;; *) continue ;; esac ;;
    classic-dark) case "$tour_name" in classic-dark-*) ;; *) continue ;; esac ;;
  esac
  if [ "$tour_skip_purchase" = "1" ]; then
    case "$tour_name" in *-cloud-active) continue ;; esac
  fi
  TOUR_SECTION_FLOWS+=("$tour_flow")
done
unset tour_flow tour_name
ANDROID_REAL_FLOWS=(
  "$MAESTRO_DIR/flows/smoke/launch-android.yaml"
  "$MAESTRO_DIR/flows/onboarding/first-run.yaml"
  "$MAESTRO_DIR/flows/hosted/setup.yaml"
  ${TOUR_SECTION_FLOWS[@]+"${TOUR_SECTION_FLOWS[@]}"}
)
ANDROID_MOCK_FLOWS=(
  "${ANDROID_REAL_FLOWS[@]}"
  "$MAESTRO_DIR/flows/local/settings-peers.yaml"
  "$MAESTRO_DIR/flows/local/toggle.yaml"
)
IOS_SAFE_FLOWS=(
  "$MAESTRO_DIR/flows/smoke/launch-ios.yaml"
  "$MAESTRO_DIR/flows/onboarding/first-run.yaml"
  "$MAESTRO_DIR/flows/hosted/setup.yaml"
)
DESTRUCTIVE_FLOW="$MAESTRO_DIR/flows/hosted/purchase.yaml"

if [ "$DO_ANDROID" = true ]; then
  log "Tour: uploading ${#TOUR_SECTION_FLOWS[@]} of $tour_sections_total section flows (TOUR_SKIN='$tour_skin', TOUR_SKIP_PURCHASE='$tour_skip_purchase')"
fi

if [ "$SKIP_BUILD" = false ]; then
  if [ "$DO_ANDROID" = true ] && [ "$DO_IOS" = true ]; then
    "$PROJECT_DIR/scripts/e2e-build.sh" android-real
    "$PROJECT_DIR/scripts/e2e-build.sh" ios
  elif [ "$DO_ANDROID" = true ]; then
    if [ "$DO_ANDROID_REAL" = true ] && [ "$DO_ANDROID_MOCK" = true ]; then
      "$PROJECT_DIR/scripts/e2e-build.sh" android
    elif [ "$DO_ANDROID_REAL" = true ]; then
      "$PROJECT_DIR/scripts/e2e-build.sh" android-real
    elif [ "$DO_ANDROID_MOCK" = true ]; then
      "$PROJECT_DIR/scripts/e2e-build.sh" android-mock
    fi
  elif [ "$DO_IOS" = true ]; then
    "$PROJECT_DIR/scripts/e2e-build.sh" ios
  fi
fi

stage_maestro_workspace() {
  local name="$1"
  shift
  local root="$LOG_DIR/maestro-$name"
  rm -rf "$root"
  mkdir -p "$root/subflows"
  cp "$MAESTRO_DIR/config.yaml" "$root/config.yaml"
  cp "$MAESTRO_DIR"/subflows/*.yaml "$root/subflows/"

  local flow rel
  for flow in "$@"; do
    rel="${flow#"$MAESTRO_DIR"/}"
    mkdir -p "$root/$(dirname "$rel")"
    cp "$flow" "$root/$rel"
    # Keep the tour's relative runFlow paths intact within this same suite:
    # tour flows (tour.yaml, sections/*) reach tour/subflows/, which reach
    # the shared subflows/ copied above.
    case "$rel" in
      tour/*)
        if [ ! -d "$root/tour/subflows" ]; then
          cp -R "$MAESTRO_DIR/tour/subflows" "$root/tour/subflows"
        fi
        ;;
    esac
  done

  printf '%s\n' "$root"
}

TICKET_DIR=""
TICKET_STATE_FILE=""
TICKET_OUT_FILE=""

cleanup_clerk_tickets() {
  if [ -n "$clerk_secret_key" ] && [ -n "$TICKET_STATE_FILE" ] && [ -f "$TICKET_STATE_FILE" ]; then
    CONDUIT_E2E_CLERK_SECRET_KEY="$clerk_secret_key" \
      CONDUIT_E2E_CLERK_API_BASE_URL="$clerk_api_base_url" \
      node "$PROJECT_DIR/scripts/e2e-clerk-tickets.mjs" cleanup \
      --state-file "$TICKET_STATE_FILE" || true
  fi
  if [ -n "$TICKET_DIR" ] && [ -d "$TICKET_DIR" ]; then
    rm -rf "$TICKET_DIR"
  fi
}

read_ticket_slot() {
  local slot="$1"
  [ -n "$TICKET_OUT_FILE" ] && [ -f "$TICKET_OUT_FILE" ] || return 0
  node -e '
const fs = require("node:fs");
const data = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const token = data && data.slots && data.slots[process.argv[2]];
if (typeof token === "string" && token.length > 0) process.stdout.write(token);
' "$TICKET_OUT_FILE" "$slot"
}

tour_ticket_slots_for_suite() {
  local prefix="$1"
  local flow name
  for flow in ${TOUR_SECTION_FLOWS[@]+"${TOUR_SECTION_FLOWS[@]}"}; do
    name="$(basename "$flow" .yaml)"
    case "$name" in
      current-6-cloud-account) printf '%s\n' "${prefix}_current_account" ;;
      classic-dark-6-cloud-account) printf '%s\n' "${prefix}_classic_dark_account" ;;
      current-7-cloud-active) printf '%s\n' "${prefix}_current_active" ;;
      classic-dark-7-cloud-active) printf '%s\n' "${prefix}_classic_dark_active" ;;
    esac
  done
}

append_tour_ticket_args() {
  local prefix="$1"
  local slot env_name token
  TOUR_TICKET_ENV_ARGS=()
  [ -n "$TICKET_OUT_FILE" ] && [ -f "$TICKET_OUT_FILE" ] || return 0
  for slot in $(tour_ticket_slots_for_suite "$prefix"); do
    case "$slot" in
      *_current_account) env_name="TEST_TICKET_CURRENT_ACCOUNT" ;;
      *_classic_dark_account) env_name="TEST_TICKET_CLASSIC_DARK_ACCOUNT" ;;
      *_current_active) env_name="TEST_TICKET_CURRENT_ACTIVE" ;;
      *_classic_dark_active) env_name="TEST_TICKET_CLASSIC_DARK_ACTIVE" ;;
      *) continue ;;
    esac
    token="$(read_ticket_slot "$slot")"
    if [ -n "$token" ]; then
      TOUR_TICKET_ENV_ARGS+=(-e "${env_name}=${token}")
    fi
  done
}

mint_clerk_tickets_if_configured() {
  [ -n "$clerk_secret_key" ] || return 0

  local slots=()
  local slot
  if [ "$DO_ANDROID" = true ]; then
    if [ "$DO_ANDROID_REAL" = true ]; then
      for slot in $(tour_ticket_slots_for_suite "android_real"); do
        slots+=("$slot")
      done
    fi
    if [ "$DO_ANDROID_MOCK" = true ]; then
      for slot in $(tour_ticket_slots_for_suite "android_mock"); do
        slots+=("$slot")
      done
    fi
    if [ "$RUN_DESTRUCTIVE" = true ]; then
      slots+=("android_purchase")
    fi
  fi
  if [ "$DO_IOS" = true ] && [ "$RUN_DESTRUCTIVE" = true ]; then
    slots+=("ios_purchase")
  fi

  [ "${#slots[@]}" -gt 0 ] || return 0

  TICKET_DIR="$(mktemp -d "${TMPDIR:-/tmp}/conduit-e2e-tickets.XXXXXX")"
  chmod 700 "$TICKET_DIR"
  TICKET_STATE_FILE="$TICKET_DIR/state.json"
  TICKET_OUT_FILE="$TICKET_DIR/tickets.json"
  trap cleanup_clerk_tickets EXIT

  local slots_csv
  slots_csv="$(IFS=,; printf '%s' "${slots[*]}")"
  local expires_in=$((cloud_wait_minutes * 60))
  if [ "$expires_in" -gt 86400 ]; then
    expires_in=86400
  fi

  log "Minting ${#slots[@]} single-use Clerk sign-in ticket(s) (TTL ${expires_in}s)"
  CONDUIT_E2E_CLERK_SECRET_KEY="$clerk_secret_key" \
    CONDUIT_E2E_CLERK_EMAIL_DOMAIN="$clerk_email_domain" \
    CONDUIT_E2E_CLERK_API_BASE_URL="$clerk_api_base_url" \
    node "$PROJECT_DIR/scripts/e2e-clerk-tickets.mjs" mint \
    --slots "$slots_csv" \
    --prefix "$(test_alias_prefix e2e)" \
    --expires-in "$expires_in" \
    --state-file "$TICKET_STATE_FILE" \
    --out-file "$TICKET_OUT_FILE"
}

cloud_android_real() {
  local flows_dir
  flows_dir="$(stage_maestro_workspace android-real "${ANDROID_REAL_FLOWS[@]}")"
  append_tour_ticket_args "android_real"
  run_cloud_with_retry "android-real" \
    --project-id "$cloud_project_id" \
    -e "TEST_ALIAS_PREFIX=$(test_alias_prefix androidreal)" \
    ${TOUR_ENV_ARGS[@]+"${TOUR_ENV_ARGS[@]}"} \
    ${TOUR_TICKET_ENV_ARGS[@]+"${TOUR_TICKET_ENV_ARGS[@]}"} \
    "$APK_REAL_OUT" "$flows_dir"
}

cloud_android_mock() {
  local flows_dir
  flows_dir="$(stage_maestro_workspace android-mock "${ANDROID_MOCK_FLOWS[@]}")"
  append_tour_ticket_args "android_mock"
  run_cloud_with_retry "android-mock" \
    --project-id "$cloud_project_id" \
    -e "TEST_ALIAS_PREFIX=$(test_alias_prefix androidmock)" \
    ${TOUR_ENV_ARGS[@]+"${TOUR_ENV_ARGS[@]}"} \
    ${TOUR_TICKET_ENV_ARGS[@]+"${TOUR_TICKET_ENV_ARGS[@]}"} \
    "$APK_MOCK_OUT" "$flows_dir"
}

cloud_android_destructive() {
  local flows_dir
  flows_dir="$(stage_maestro_workspace android-destructive "$DESTRUCTIVE_FLOW")"
  local ticket_args=()
  local ticket
  ticket="$(read_ticket_slot "android_purchase")"
  if [ -n "$ticket" ]; then
    ticket_args+=(-e "TEST_SIGN_IN_TICKET=$ticket")
  fi
  run_cloud_with_retry "android-destructive" \
    --project-id "$cloud_project_id" \
    -e "TEST_ALIAS_PREFIX=$(test_alias_prefix androiddestructive)" \
    ${ticket_args[@]+"${ticket_args[@]}"} \
    "$APK_REAL_OUT" "$flows_dir"
}

cloud_ios() {
  local flows_dir
  flows_dir="$(stage_maestro_workspace ios "${IOS_SAFE_FLOWS[@]}")"
  run_cloud_with_retry "ios" \
    --project-id "$cloud_project_id" \
    --device-model "$IOS_DEVICE_MODEL" \
    --device-os "$IOS_DEVICE_OS" \
    -e "TEST_ALIAS_PREFIX=$(test_alias_prefix ios)" \
    "$IOS_ZIP_OUT" "$flows_dir"
}

cloud_ios_destructive() {
  local flows_dir
  flows_dir="$(stage_maestro_workspace ios-destructive "$DESTRUCTIVE_FLOW")"
  local ticket_args=()
  local ticket
  ticket="$(read_ticket_slot "ios_purchase")"
  if [ -n "$ticket" ]; then
    ticket_args+=(-e "TEST_SIGN_IN_TICKET=$ticket")
  fi
  run_cloud_with_retry "ios-destructive" \
    --project-id "$cloud_project_id" \
    --device-model "$IOS_DEVICE_MODEL" \
    --device-os "$IOS_DEVICE_OS" \
    -e "TEST_ALIAS_PREFIX=$(test_alias_prefix iosdestructive)" \
    ${ticket_args[@]+"${ticket_args[@]}"} \
    "$IOS_ZIP_OUT" "$flows_dir"
}

if [ "$DO_ANDROID" = true ]; then
  if [ "$DO_ANDROID_REAL" = true ] || [ "$RUN_DESTRUCTIVE" = true ]; then
    [ -f "$APK_REAL_OUT" ] || { echo "Missing $APK_REAL_OUT" >&2; exit 1; }
  fi
  if [ "$DO_ANDROID_MOCK" = true ]; then
    [ -f "$APK_MOCK_OUT" ] || { echo "Missing $APK_MOCK_OUT" >&2; exit 1; }
  fi
fi
if [ "$DO_IOS" = true ]; then
  [ -f "$IOS_ZIP_OUT" ] || { echo "Missing $IOS_ZIP_OUT" >&2; exit 1; }
fi

mint_clerk_tickets_if_configured

JOB_NAMES=()
JOB_PIDS=()
JOB_LOGS=()

start_job() {
  local name="$1"
  local fn="$2"
  local lf="$LOG_DIR/cloud-$name.log"
  : > "$lf"
  ( "$fn" ) >"$lf" 2>&1 &
  local pid=$!
  JOB_NAMES+=("$name")
  JOB_PIDS+=("$pid")
  JOB_LOGS+=("$lf")
  log "Launched Maestro Cloud: $name (pid $pid) -> $lf"
}

if [ "$DO_ANDROID" = true ]; then
  if [ "$DO_ANDROID_REAL" = true ]; then
    start_job "android-real" cloud_android_real
  fi
  if [ "$DO_ANDROID_MOCK" = true ]; then
    start_job "android-mock" cloud_android_mock
  fi
  if [ "$RUN_DESTRUCTIVE" = true ]; then
    start_job "android-destructive" cloud_android_destructive
  fi
fi

if [ "$DO_IOS" = true ]; then
  start_job "ios" cloud_ios
  if [ "$RUN_DESTRUCTIVE" = true ]; then
    start_job "ios-destructive" cloud_ios_destructive
  fi
fi

# Each suite's Maestro output lands in its log only when the run ends, so
# print every log in full once its job has exited.
OVERALL_RC=0
FAILED=""
for i in "${!JOB_PIDS[@]}"; do
  if wait "${JOB_PIDS[$i]}"; then :; else
    OVERALL_RC=1
    FAILED="$FAILED ${JOB_NAMES[$i]}"
  fi
  log "${JOB_NAMES[$i]} output"
  cat "${JOB_LOGS[$i]}"
done

log "Summary"
for i in "${!JOB_NAMES[@]}"; do
  case " $FAILED " in
    *" ${JOB_NAMES[$i]} "*) printf '  %-12s FAILED  (log: %s)\n' "${JOB_NAMES[$i]}" "${JOB_LOGS[$i]}" ;;
    *)                      printf '  %-12s passed  (log: %s)\n' "${JOB_NAMES[$i]}" "${JOB_LOGS[$i]}" ;;
  esac
done

if [ "$OVERALL_RC" -ne 0 ]; then
  log "One or more Maestro Cloud runs FAILED:$FAILED"
  exit 1
fi

log "Done."
