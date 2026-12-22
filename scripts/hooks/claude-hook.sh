#!/usr/bin/env bash
# Claude Code hook (05/03, 09/01): forwards the hook JSON on stdin to the ControllerDeck daemon,
# which shows the session's state on the phone. Wired into ~/.claude/settings.json by
# scripts/install.sh; hooks/install-claude-hooks.sh has the list of events.
#
# It must never get in Claude Code's way: no output (so never a permission decision), a 2 s
# cap, and exit 0 whatever happens (daemon down, curl or the token file missing).

# First, and without starting a process: hooks that run in the background can arrive in the
# wrong order, so the daemon needs the time this one started (ms; empty before bash 5).
sent="${EPOCHREALTIME-}"
sent="${sent/[.,]/}"
sent="${sent:0:13}"

port="${CONTROLLERDECK_PORT:-7420}"
token_file="${XDG_CONFIG_HOME:-$HOME/.config}/controllerdeck/hook-token"

if ! command -v curl >/dev/null 2>&1 || [[ ! -r ${token_file} ]]; then
  cat >/dev/null # drain stdin so the writer never sees a broken pipe
  exit 0
fi
token="$(head -n 1 "${token_file}" 2>/dev/null)"

# The token goes in through --config (a process substitution), not argv, so `ps` never shows it.
curl --silent --output /dev/null --max-time 2 \
  --config <(printf 'header = "X-ControllerDeck-Hook: %s"\n' "${token}") \
  -H 'Content-Type: application/json' -H "X-ControllerDeck-Sent: ${sent}" \
  --data-binary @- \
  "http://127.0.0.1:${port}/hooks/claude" >/dev/null 2>&1 || true
exit 0
