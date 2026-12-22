# 03 – Windows helper

## Goal
One small program that does what Node can't on Windows, and a safe, tested way for the daemon to talk to it. The features themselves come in 04, 05, 06 and 08.

## Implementation
1. **Project** `apps/windows-helper/` (C#, current .NET LTS): one `.exe` for x64 without a window. One folder per area: `Input`, `Windows`, `Audio`, `Media`, `Session`, `Bluetooth`.
2. **Messages** over stdin/stdout: length (4 bytes), then JSON in UTF-8. Bluetooth data uses a second kind of frame with raw bytes. stderr is for the log.
   - Request `{ id, method, params }`, answer `{ id, ok, result?, error? }`, event `{ event, data }`.
   - Input events (`pointer.move`) have no answer.
   - The daemon checks everything it receives with zod, and the helper checks every request: known method, known fields, size at most 1 MiB.
3. **Fixed list of methods.** There is none for "run a program", "evaluate" or "call any function". Starting apps goes through an id from the helper's own list ([04](04-actions-and-status.md)).
4. **Order and threads:** input is handled on its own thread, so a slow media call never delays the trackpad. Window events need a thread with a message loop.
5. **Client** (`platform/windows/helper.ts`): starts the helper, matches answers, 5 s timeout per request (longer where a person is involved), and restarts it with growing pauses from 1 s to 30 s. While it is away, its parts report "The Windows helper isn't running".
6. **No leftovers:** the helper exits when stdin closes, and releases mouse buttons and keys it holds. The daemon also puts it into a job object that ends with the daemon, if [01](01-feasibility.md) shows that stdin alone isn't enough.
7. **Version check:** the first message gives the protocol version. If it doesn't match, the daemon refuses it and says that it has to be rebuilt.
8. **Privacy:** typed text, clipboard content and window titles are never written to a log. Lengths only, as on Linux.

## Scope Limits
- One helper, one connection, only its parent. No named pipe, no port.
- No settings of its own.

## Dependencies
- .NET SDK to build it. The PC that only runs it needs nothing, if [01](01-feasibility.md) row 4 passes.
- [07/01 platform layer](../07-linux/01-platform-layer.md).

## Check When Done
- [ ] Daemon tests with a fake helper (a Node script): answers out of order, half messages, wrong JSON, timeouts, crash, wrong version.
- [ ] Helper tests: unknown methods and fields are refused, and a message over the limit ends the connection.
- [ ] Killing the helper: back within 2 s, and the phone shows its tiles as unavailable in between.
- [ ] Killing the daemon in Task Manager: the helper is gone within 2 s.
- [ ] 1,000 mouse moves while a slow request runs: none is delayed by more than 20 ms.
