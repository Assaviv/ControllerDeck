# 05 – Answering from the phone

## Goal
When Claude asks for permission or has a question, the user can answer on the phone. The prompt on the PC stays usable, and the first answer counts.

**This changes what a paired phone can do.** Until now it could only start actions from the catalog. With this, it can let Claude run a command on the PC. It is therefore off by default, turned on per phone at the PC, and only offered when the phone shows everything that is being approved.

## Step 0: check first
Try these with a throwaway hook in VS Code and in the terminal, and write the results here. If 1 or 2 fails in VS Code, stop: the feature would block the PC's own prompt.

| # | Question |
|---|---|
| 1 | While a `PermissionRequest` hook is waiting, does the PC show its prompt at once? The docs say so for programs that ask through the Agent SDK ("whichever decides first applies"); they don't name VS Code or the terminal |
| 2 | If the user answers on the PC, is the waiting hook ended? How does it notice? |
| 3 | If the hook answers first, does the PC's prompt disappear? |
| 4 | Does `AskUserQuestion` reach `PermissionRequest`, and does it accept the answers in `updatedInput`? A waiting `PreToolUse` hook isn't an option, because it would hold the question back on the PC |
| 5 | Does it work for prompts from subagents? |

## Implementation
1. **Turning it on** (never through the normal settings, because a phone can change those):
   - On the phone: Settings → Claude → "Answer from this phone". The PC shows a notification with a 6-digit code and what it allows. The code is typed on the phone, with the same limits as pairing.
   - Saved for that phone in `devices.json` as `claudeAnswers: true`. New phones don't have it. Revoking the phone removes it.
   - Turning it off needs no code, from the phone or from the PC's device list. The list shows which phones have it.
2. **A second hook script** (`claude-ask.sh`) for `PermissionRequest`. The present one stays as it is: silent and at most 2 s.
   - It sends the request to `POST /hooks/claude/ask` with the hook token and waits for the answer, at most 9 minutes (Claude Code's own limit is 10).
   - Daemon not running, no connected phone with the right, an error, or time is up: no output and exit 0, so the PC's prompt decides alone.
   - `install.sh` adds this hook only when asked (`--claude-answers`), and says what it does.
3. **Daemon** (`claude/asks.ts`): each request gets a random id and is held in memory with the socket of its hook.
   - The answer message is `claude.answer { askId, decision: 'allow' | 'deny' }`, or the chosen options for a question. The phone never sends a command or changed input.
   - An answer counts only from a phone with the right, for an open request, once. Everything else gets an error and changes nothing.
   - The request ends when the hook's connection closes, when an event shows that it was answered on the PC, or when the time is up. The phone then shows "Answered on the PC".
4. **What Claude Code gets back** is built by the daemon from fixed parts:
   - Allow: `behavior: "allow"`, once. Never `updatedPermissions`, so the phone can't create a lasting rule or change the mode.
   - Deny: `behavior: "deny"` with the fixed text "Denied from the phone".
   - Question: the original questions as they came from the hook, plus the chosen labels, checked against the options offered.
   - Claude Code's own deny rules still win over this.
5. **Showing everything:** the present popup shortens long text and leaves out file contents. That is fine for reading, but not for approving.

   | Request | "Allow" is offered when |
   |---|---|
   | Bash | The full command fits in 4,000 characters. Shown in full, with line breaks; invisible and direction-changing characters are made visible |
   | Edit, Write | Full path and the complete change fit in 16,000 characters |
   | WebFetch, WebSearch | The full address or query is shown |
   | MCP and other tools | The server, tool and complete input fit in 4,000 characters |
   | Leaving plan mode, changing Claude's settings, anything unknown | Never. "Answer on the PC" |

   "Deny" is always offered. File contents and commands are sent only to phones with the right, only for the open request, and aren't kept.
6. **On the phone:** the sheet shows the project, who asks (main or which subagent), the request, and **Deny** / **Allow once**.
   - "Allow once" has to be held for 0.7 s, so a stray tap does nothing. Buttons react only 0.5 s after a request appears or changes, so nobody approves the one that just slid in.
   - Several requests: one after the other, oldest first, with "1 of 3".
   - Questions: options as buttons, several where allowed. "Something else" stays on the PC in this version.
7. **Record:** the daemon logs time, phone, tool and decision. Not the command or contents.

## Risks
- **An open phone on the desk.** The deck keeps the screen on, so anyone who can touch it could approve. Holding the button doesn't stop them. The page that turns this on says so.
- **A stolen phone** has the right until it is revoked. Over the cable or Bluetooth it must be near the PC to use it.
- **Deciding on a small screen** is easier to get wrong. That is why only complete requests can be approved, and only once.
- **Other programs of the same user** can read the hook token and send false requests. They would only get their own answer back, but could try to confuse the user. They could already act as the user anyway.

## Scope Limits
- No "always allow", no mode changes, no edited commands, no typed text.
- No answers by voice, sound or a deck button.
- Nothing is approved automatically.

## Dependencies
- [01](01-session-details.md) (whose request it is), [03](03-tiles-and-sheet.md) (the sheet).
- A security review of this branch before it is merged.

## Check When Done
- [ ] Step 0 is answered for VS Code and the terminal.
- [ ] Without the right: `claude.answer` is refused, and full commands or contents never reach that phone.
- [ ] A phone can't give itself the right through `config.put` or any other message.
- [ ] Answering twice, late, for another id, or after "Answered on the PC" does nothing.
- [ ] Allow, deny and a question, each from the phone and each from the PC. Both at the same moment: one counts, no error.
- [ ] A cable pulled out while a request is open: the PC's prompt still works.
- [ ] Daemon stopped while a request is open: the PC's prompt still works, and Claude goes on.
- [ ] A command one character too long offers no "Allow".
- [ ] A command with a hidden line break or a right-to-left character is shown as what it is.
- [ ] A command that Claude Code's rules forbid stays forbidden after "Allow".
- [ ] Revoking the phone during an open request: its answer is refused.
