#!/usr/bin/env bash
# Adds ControllerDeck's Claude Code hooks to a Claude Code settings file: claude-hook.sh for the
# events listed below (05/03, 09/01), and claude-ask.sh for permission requests (09/05), which
# does nothing until a phone was given the right to answer, with a code shown on this PC.
# PreToolUse gets two entries: AskUserQuestion, and one for all tools that runs in the background
# (async), so it never delays a tool call.
# Idempotent: an existing ControllerDeck entry (any command ending in /claude-hook.sh or
# /claude-ask.sh) is updated in place (command and matcher), never duplicated; everything else in
# the file is kept. The file is backed up before it is changed, and left alone when nothing
# changes.
#
#   install-claude-hooks.sh [settings.json] [hook command] [ask command]
# Defaults: ~/.claude/settings.json and this folder's two scripts. Needs jq.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SETTINGS="${1:-$HOME/.claude/settings.json}"
HOOK_CMD="${2:-${HERE}/claude-hook.sh}"
ASK_CMD="${3:-${HERE}/claude-ask.sh}"
# Claude Code runs the command through a shell.
if [[ ${HOOK_CMD} == *" "* ]]; then HOOK_CMD="\"${HOOK_CMD}\""; fi
if [[ ${ASK_CMD} == *" "* ]]; then ASK_CMD="\"${ASK_CMD}\""; fi

if ! command -v jq >/dev/null; then
  echo "jq is required (install the package jq)" >&2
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

# shellcheck disable=SC2016 # $hook and $ask are jq variables
merged="$(jq --arg hook "${HOOK_CMD}" --arg ask "${ASK_CMD}" '
  # An event can have two entries of ours: the script or async tells them apart.
  def ours($s): ((.command? // "") | test("/claude-" + $s.script + "\\.sh\"?$")) and (.async? == true) == ($s.async == true);
  def has_ours($s): (.hooks | type) == "array" and any(.hooks[]; ours($s));
  .hooks = (.hooks // {})
  | reduce (
      ("Notification", "Stop", "StopFailure", "UserPromptSubmit", "Interrupt", "SessionStart",
       "SessionEnd", "PostToolUse", "PostToolUseFailure", "PermissionRequest", "SubagentStart",
       "SubagentStop", "PreCompact", "PostCompact", "PostModelSwitch" | { event: . }),
      # Claude waits for this one, so the question is on the phone as it opens on the PC.
      { event: "PreToolUse", matcher: "AskUserQuestion" },
      { event: "PreToolUse", async: true },
      # Waits for a phone, next to the prompt on the PC.
      { event: "PermissionRequest", script: "ask", cmd: $ask }
    ) as $entry (.;
      ({ script: "hook", cmd: $hook } + $entry) as $spec
      | $spec.event as $event
      | (if $spec.matcher then { matcher: $spec.matcher } else {} end) as $m
      | (if $spec.async then { async: true } else {} end) as $a
      | (.hooks[$event] // []) as $entries
      | .hooks[$event] =
          if any($entries[]; has_ours($spec))
          # Already there: point it at this checkout, in place (the repo may have moved).
          then $entries | map(if has_ours($spec) then (.hooks |= map(if ours($spec) then .command = $spec.cmd else . end)) + $m else . end)
          else $entries + [ $m + { hooks: [ { type: "command", command: $spec.cmd } + $a ] } ]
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
echo "Claude Code hooks added to ${SETTINGS}. Restart running Claude Code sessions to use them."
echo "claude-ask.sh lets a phone answer permission requests and questions, once \"Answer Claude from"
echo "this phone\" is turned on there and confirmed with the code this PC shows."
echo "Until then it does nothing."
