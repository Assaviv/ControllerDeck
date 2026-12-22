# 05 – Answering from the phone

## Goal
When Claude asks for permission or has a question, the phone shows the complete request. With a setting, the user can also answer it there. The prompt on the PC stays usable, and the first answer counts.

| | Every paired phone | A phone with "Answer from this phone" on |
|---|---|---|
| See the complete request | Yes, from the start | Yes |
| Allow, deny, choose an option | No: "Answer on the PC" | Yes |

Decided by the user on 2026-12-22: on by default, but read-only. The setting makes it write too.

**Answering changes what a paired phone can do.** Until now it could only start actions from the catalog. With this, it can let Claude run a command on the PC. Answering is therefore off until it is turned on for that phone, confirmed at the PC, and only offered when the phone shows everything that is being approved.

## Step 0: check first
**Result (2026-12-22): 1, 3, 4 and 5 work, 2 works for the prompt but the hook isn't ended.** So answering was built, and the daemon ends the hook itself. Still open: the same check in the real VS Code, by hand ([TESTING.md](../../TESTING.md), 09/05).

Tested with a hook that waits on a throwaway server, in an empty folder, without the user's own settings:
- **Terminal:** the real `claude` 2.1.336 in a terminal (tmux, not visible).
- **Stand-in for VS Code:** the extension's own `claude` 2.1.355, started with the options that the extension uses, with a script in the place of the extension: requests come as JSON lines (`can_use_tool`), answers go back the same way. This isn't VS Code itself. It shows when the extension is asked and told to take the prompt away, not what is on the screen.

| # | Question | Terminal | Stand-in for VS Code |
|---|---|---|---|
| 1 | While a `PermissionRequest` hook waits, does the PC show its prompt at once? | Yes, and it can be answered | Yes: the request arrives about 10 ms before the hook even starts |
| 2 | If the user answers on the PC, is the waiting hook ended? | **No.** Claude goes on at once, but the hook stays until its time is up or the session ends | **No**, the same after Allow and after Deny. It gets SIGTERM only when the session ends |
| 3 | If the hook answers first, does the PC's prompt disappear? | Yes, "Allowed by PermissionRequest hook" | Yes: `control_cancel_request` about 15 ms later |
| 4 | Does `AskUserQuestion` reach `PermissionRequest`, with the answers in `updatedInput`? | Yes, also with several choices ("Milk, Lemon") | Yes |
| 5 | Prompts from subagents? | Yes, for a subagent in the background; the request has `agent_id` and `agent_type` | Yes |

Also seen:
- Both answers at the same moment (the PC allows, the hook denies): one counts, no error. The other is ignored.
- After Deny on the PC there is no event of its own. The next one is `Stop`, or the next tool call.
- After Allow on the PC the next event is `PostToolUse`, when the command has **finished**. Until then nothing tells the daemon that the PC answered.
- An `ask` rule doesn't stop the hook's "allow".
- `CLAUDE_CODE_ENTRYPOINT` in the hook's environment is `cli` in the terminal and `claude-vscode` in the stand-in.

## Implementation
0. **Reading** (every paired phone, no setting): the present hook already sends the whole request. The daemon keeps the complete text of an open request in memory, sends it to a phone only while its sheet shows that request, and drops it when the request ends. The limits of step 5 apply; above them the sheet shows the start and says that it is cut. No new hook, and nothing waits.
1. **Turning on answering** (never through the synced settings, because a phone can change those):
   - On the phone: Settings → Claude → "Answer from this phone". The PC shows a notification with a 6-digit code and what it allows. The code is typed on the phone, with the same limits as pairing.
   - Saved for that phone in `devices.json` as `claudeAnswers: true`. New phones don't have it. Revoking the phone removes it.
   - Turning it off needs no code, from the phone or from the PC's device list. The list shows which phones have it.
2. **A second hook script** (`claude-ask.sh`) for `PermissionRequest`. The present one stays as it is: silent and at most 2 s.
   - It sends the request to `POST /hooks/claude/ask` with the hook token and waits for the answer, at most 9 minutes (Claude Code's own limit is 10).
   - Daemon not running, no connected phone with the right, an error, or time is up: no output and exit 0, so the PC's prompt decides alone. While no phone has the right, it is over at once.
   - The normal hook installer adds it, so that the setting is the only switch. The installer says what it does. If step 0 fails for VS Code, it isn't installed.
3. **Daemon** (`claude/asks.ts`): each request gets a random id and is held in memory with the socket of its hook.
   - The answer message is `claude.answer { askId, decision: 'allow' | 'deny' }`, or the chosen options for a question. The phone never sends a command or changed input.
   - An answer counts only from a phone with the right, for an open request, once. Everything else gets an error and changes nothing.
   - The request ends when the hook's connection closes, when an event shows that it was answered on the PC, or when the time is up. The phone then shows "Answered on the PC".
4. **What Claude Code gets back** is built by the daemon from fixed parts:
   - Allow: `behavior: "allow"`, once. Never `updatedPermissions`, so the phone can't create a lasting rule or change the mode.
   - Deny: `behavior: "deny"` with the fixed text "Denied from the phone".
   - Question: the original questions as they came from the hook, plus the chosen labels, checked against the options offered.
   - Claude Code's own deny rules still win over this.
5. **Showing everything:** the present popup shortens long text and leaves out file contents. The sheet shows the complete request instead, to every paired phone. It is also the condition for approving.

   | Request | "Allow" is offered when |
   |---|---|
   | Bash | The full command fits in 4,000 characters. Shown in full, with line breaks; invisible and direction-changing characters are made visible |
   | Edit, Write | Full path and the complete change fit in 16,000 characters |
   | WebFetch, WebSearch | The full address or query is shown |
   | MCP and other tools | The server, tool and complete input fit in 4,000 characters |
   | Leaving plan mode, changing Claude's settings, anything unknown | Never. "Answer on the PC" |

   To a phone with the right, "Deny" is always offered. File contents and commands are sent only to paired phones, only for the open request, and aren't kept or logged.
6. **On the phone:** the sheet shows the project, who asks (main or which subagent) and the request. With the right also **Deny** / **Allow once**; without it "Answer on the PC", and a line that says where to turn answering on.
   - "Allow once" has to be held for 0.7 s, so a stray tap does nothing. Buttons react only 0.5 s after a request appears or changes, so nobody approves the one that just slid in.
   - Several requests: one after the other, oldest first, with "1 of 3".
   - Questions: options as buttons, several where allowed. "Something else" stays on the PC in this version.
7. **Record:** the daemon logs time, phone, tool and decision. Not the command or contents.

## Risks
- **Reading is on for every paired phone,** so whoever sees the screen can read commands and file changes that Claude asks about. The deck already showed the command's start and the file's name. Only an open sheet shows more.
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
- [ ] Without the right: the complete request is shown, there are no buttons, and `claude.answer` is refused.
- [ ] A phone that isn't paired, or whose sheet is closed, never gets the complete request. It is gone from the daemon's memory when the request ends.
- [ ] With no phone that has the right, a permission prompt on the PC isn't delayed.
- [ ] A phone can't give itself the right through `config.put` or any other message.
- [ ] Answering twice, late, for another id, or after "Answered on the PC" does nothing.
- [ ] Allow, deny and a question, each from the phone and each from the PC. Both at the same moment: one counts, no error.
- [ ] A cable pulled out while a request is open: the PC's prompt still works.
- [ ] Daemon stopped while a request is open: the PC's prompt still works, and Claude goes on.
- [ ] A command one character too long offers no "Allow".
- [ ] A command with a hidden line break or a right-to-left character is shown as what it is.
- [ ] A command that Claude Code's rules forbid stays forbidden after "Allow".
- [ ] Revoking the phone during an open request: its answer is refused.
