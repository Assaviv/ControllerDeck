#!/usr/bin/env bash
# Claude Code hook for permission requests and questions (09/05): lets a phone answer them. It
# sends the request to the ControllerDeck daemon and waits up to 9 minutes for a phone's answer.
# The PC shows its own prompt all the time, and whoever answers first counts.
#
# It is over at once while no phone may answer. Then, and whenever anything goes wrong (daemon
# stopped, broken answer, time is up), it prints nothing and exits 0: the PC's prompt decides.
# claude-hook.sh stays separate: it only reports, and never decides.

sent="${EPOCHREALTIME-}"
sent="${sent/[.,]/}"
sent="${sent:0:13}"

port="${CONTROLLERDECK_PORT:-7420}"
token_file="${XDG_CONFIG_HOME:-$HOME/.config}/controllerdeck/hook-token"

give_up() {
  cat >/dev/null # drain stdin so the writer never sees a broken pipe
  exit 0
}

# Only where someone sits at a prompt. `claude -p` and other programs would be held up instead:
# without an answer Claude Code refuses there at once.
case "${CLAUDE_CODE_ENTRYPOINT-}" in
  cli | claude-vscode) ;;
  *) give_up ;;
esac

# The answer can let Claude run a command, so it must come from this user's daemon and not from
# another user's program that took the port while the daemon was down.
is_ours() {
  local want local_address state uid
  printf -v want '0100007F:%04X' "${port}" 2>/dev/null || return 1
  while read -r _ local_address _ state _ _ _ uid _; do
    [[ ${local_address} == "${want}" && ${state} == 0A ]] || continue
    [[ ${uid} == "${UID}" ]]
    return
  done </proc/net/tcp
  return 1
} 2>/dev/null

if ! command -v curl >/dev/null 2>&1 || [[ ! -r ${token_file} ]] || ! is_ours; then give_up; fi
token="$(head -n 1 "${token_file}" 2>/dev/null)"

# The token goes in through --config, not argv, so `ps` never shows it. A little longer than the
# daemon waits, so that the daemon ends it.
answer="$(curl -q --silent --fail --noproxy '*' --max-time 560 --max-filesize 1048576 \
  --config <(printf 'header = "X-ControllerDeck-Hook: %s"\n' "${token}") \
  -H 'Content-Type: application/json' -H "X-ControllerDeck-Sent: ${sent}" \
  --data-binary @- \
  "http://127.0.0.1:${port}/hooks/claude/ask" 2>/dev/null)" || exit 0

# Whole and in the one shape the daemon sends, or nothing.
start='{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"'
if [[ ${answer} == "${start}"* && ${answer} == *'}}}' ]]; then printf '%s\n' "${answer}"; fi
exit 0
