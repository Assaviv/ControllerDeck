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
   - On the phone: Settings → "Answer Claude from this phone". The PC shows a notification with a 6-digit code and what it allows. The code is typed on the phone, with the same limits as pairing.
   - Saved for that phone in `devices.json` as `claudeAnswers: true`. New phones don't have it. Revoking the phone removes it.
   - Turning it off needs no code, from the phone or from the PC's device list. The list shows which phones have it.
2. **A second hook script** (`claude-ask.sh`) for `PermissionRequest`. The present one stays as it is: silent and at most 2 s.
   - It sends the request to `POST /hooks/claude/ask` with the hook token and waits for the answer, at most 9 minutes (Claude Code's own limit is 10).
   - Daemon not running, no connected phone with the right, an error, or time is up: no output and exit 0, so the PC's prompt decides alone. While no phone has the right, it is over at once.
   - The normal hook installer adds it, so that the setting is the only switch. The installer says what it does. If step 0 fails for VS Code, it isn't installed.
3. **Daemon** (`claude/asks.ts`): each request gets a random id and is held in memory with the socket of its hook.
   - The answer message is `claude.answer { askId, decision: 'allow' | 'deny' }`, or the chosen options for a question. The phone never sends a command or changed input.
   - An answer counts only from a phone with the right, for an open request, once. Everything else gets an error and changes nothing.
   - The request ends when an event shows that it was answered on the PC, or that the session went on or ended. The phone then shows "Answered on the PC". When the hook is gone or its time is up, the PC's prompt is still there: the request stays readable, but can't be answered from the phone any more.
4. **What Claude Code gets back** is built by the daemon from fixed parts:
   - Allow: `behavior: "allow"`, once. Never `updatedPermissions`, so the phone can't create a lasting rule or change the mode.
   - Deny: `behavior: "deny"` with the fixed text "Denied from the phone".
   - Question: the original questions as they came from the hook, plus the chosen labels, checked against the options offered.
   - Claude Code's own deny rules still win over this.
5. **Showing everything:** the present popup shortens long text and leaves out file contents. The sheet shows the complete request instead, to every paired phone. It is also the condition for approving.

   | Request | "Allow" is offered when |
   |---|---|
   | Bash | The full command fits in 4,000 characters. Shown in full, with line breaks; invisible and direction-changing characters are made visible |
   | Edit, Write | Full path and the complete change fit in 16,000 characters, and the file isn't one of Claude's settings or ControllerDeck's own |
   | WebFetch, WebSearch | The full address or query is shown |
   | MCP tools, Read, Glob, Grep, MultiEdit, NotebookEdit | The tool and its complete input fit in 4,000 characters |
   | Leaving plan mode, starting agents, changing Claude's settings, any other tool | Never. "This can only be allowed on the PC" |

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
- [ ] Step 0 is answered for VS Code and the terminal. (Terminal: yes. VS Code: only with a stand-in; the check in the real VS Code is in TESTING.md.)
- [x] Without the right: the complete request is shown, there are no buttons, and `claude.answer` is refused. (Tests, headless Chrome.)
- [x] A phone that isn't paired, or whose sheet is closed, never gets the complete request. It is gone from the daemon's memory when the request ends. (Tests.)
- [x] With no phone that has the right, a permission prompt on the PC isn't delayed. (The hook took 30 ms, and the PC shows its prompt without waiting for it.)
- [x] A phone can't give itself the right through `config.put` or any other message. (Tests.)
- [x] Answering twice, late, for another id, or after "Answered on the PC" does nothing. (Tests.)
- [x] Allow, deny and a question from the phone, and one permission answered on the PC, with the real `claude` 2.1.356 in a terminal. Both at the same moment: one counts, no error (stand-in, step 0).
- [ ] The same in VS Code and with the real phone.
- [x] A cable pulled out while a request is open: the PC's prompt still works. (Follows from step 0; the hook goes on waiting for the phone. Not tried with a real cable.)
- [x] Daemon stopped while a request is open: the hook ends at once without output. (Tried with the hook script; not with a Claude session.)
- [x] A command one character too long offers no "Allow". (Tests, headless Chrome.)
- [x] A command with a hidden line break or a right-to-left character is shown as what it is. (Tests, headless Chrome.)
- [x] A command that Claude Code's rules forbid stays forbidden. (Real `claude`: with a deny rule there is no request at all, so nothing to allow.)
- [x] Revoking the phone during an open request: its answer is refused. (Tests.)

## Notes (as built)
- **Files:** daemon `claude/asks.ts` (open requests, waiting hooks, who may answer), `claude/request.ts` (what is shown), `claude/approve.ts` (what may be allowed, and what Claude Code gets back), `claude/right.ts` (turning it on and off), route in `hooks/claude.ts`. Phone `state/claudeAsk.ts`, `ui/ClaudeRequest.tsx`, `ui/ClaudeAnswer.tsx`, `ui/AnswerSetting.tsx`, `ui/exactText.ts` (marks what can't be seen). Messages in `packages/protocol/src/claude-ask.ts`. Script `scripts/hooks/claude-ask.sh`.
- **The daemon ends the hook**, because Claude Code doesn't (step 0). It takes later events as the sign that the PC answered. In doubt it ends the request, since the PC's prompt always works.
- **After "Yes" on the PC a long command stays on the phone** until it has finished, because no event comes before that. An answer from the phone then changes nothing in Claude Code, although the phone says "Answered from a phone".
- **Only a phone that is connected when Claude asks can answer.** One that connects later can read the request.
- **The hook waits only in a terminal and in VS Code** (`CLAUDE_CODE_ENTRYPOINT`), and not in the mode that refuses everything without asking. `claude -p` would only be held up.
- **The hook checks that the port belongs to a program of the same user** before it takes an answer from there.
- **The right is checked at every answer.** An answer counts only for the request that this phone was shown last.
- **The Allow button is below the whole request,** so a long one has to be scrolled through.
- **Wrong codes count across connections:** after 5, no new code for 2 minutes.
- **A question can be answered** when all its text fits in 4,000 characters. "Deny" is there too.
- **Commands aren't analysed.** A command that names Claude's settings file isn't offered for Allow, but that is a help, not a barrier: a command can reach a file in many ways. The user has to read it.
- **Opened with the tile that says "Needs input",** the sheet closes when the request is answered, as before. Opened another way, it stays and says who answered.
- **An already paired phone can also type on the PC** (keyboard and trackpad tiles). So the code keeps a phone from getting this right by accident or alone, but it isn't a wall against a paired phone in the wrong hands. Revoke that one.
