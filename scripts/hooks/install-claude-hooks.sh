#!/usr/bin/env bash
# Adds ControllerDeck's Claude Code hook (claude-hook.sh) to a Claude Code settings file for
# Notification, Stop, UserPromptSubmit, Interrupt, SessionEnd, PostToolUse and PostToolUseFailure (05/03). Idempotent: an existing ControllerDeck
# entry (any command ending in /claude-hook.sh) is updated in place, never duplicated;
# everything else in the file is kept. The file is backed up before it is changed, and left alone when nothing
# changes.
#
#   install-claude-hooks.sh [settings.json] [hook command]
# Defaults: ~/.claude/settings.json and this folder's claude-hook.sh. Needs jq.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SETTINGS="${1:-$HOME/.claude/settings.json}"
HOOK_CMD="${2:-${HERE}/claude-hook.sh}"
# Claude Code runs the command through a shell.
if [[ ${HOOK_CMD} == *" "* ]]; then HOOK_CMD="\"${HOOK_CMD}\""; fi

if ! command -v jq >/dev/null; then
  echo "jq is required (sudo dnf install jq)" >&2
  exit 1
fi

mkdir -p "$(dirname "${SETTINGS}")"
if [[ -s ${SETTINGS} ]]; then
  current="$(cat "${SETTINGS}")"
  if ! jq -e 'type == "object"' >/dev/null 2>&1 <<<"${current}"; then
    echo "${SETTINGS} is not a JSON object; not touching it" >&2
    exit 1
  fi
else
  current='{}'
fi

# shellcheck disable=SC2016 # $cmd is a jq variable
merged="$(jq --arg cmd "${HOOK_CMD}" '
  def ours: (.command? // "") | test("/claude-hook\\.sh\"?$");
  def has_ours: (.hooks | type) == "array" and any(.hooks[]; ours);
  .hooks = (.hooks // {})
  | reduce ("Notification", "Stop", "UserPromptSubmit", "Interrupt", "SessionEnd", "PostToolUse", "PostToolUseFailure") as $event (.;
      (.hooks[$event] // []) as $entries
      | .hooks[$event] =
          if any($entries[]; has_ours)
          # Already there: point it at this checkout, in place (the repo may have moved).
          then $entries | map(if has_ours then .hooks |= map(if ours then .command = $cmd else . end) else . end)
          else $entries + [ { hooks: [ { type: "command", command: $cmd } ] } ]
          end)
' <<<"${current}")"

if [[ "$(jq -S . <<<"${current}")" == "$(jq -S . <<<"${merged}")" ]]; then
  echo "Claude Code hooks already set in ${SETTINGS}"
  exit 0
fi

if [[ -e ${SETTINGS} ]]; then
  backup="${SETTINGS}.controllerdeck-bak.$(date +%Y%m%d-%H%M%S).$$"
  cp -p "${SETTINGS}" "${backup}"
  echo "backed up ${SETTINGS} to ${backup}"
fi
tmp="$(mktemp "${SETTINGS}.XXXXXX")"
printf '%s\n' "${merged}" >"${tmp}"
if [[ -e ${SETTINGS} ]]; then chmod --reference="${SETTINGS}" "${tmp}"; fi
mv -f "${tmp}" "${SETTINGS}"
echo "Claude Code hooks added to ${SETTINGS} (Notification, Stop, UserPromptSubmit, Interrupt, SessionEnd, PostToolUse, PostToolUseFailure)"
