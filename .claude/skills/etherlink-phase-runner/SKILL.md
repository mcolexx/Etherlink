---

name: etherlink-phase-runner
description: Use at the start and end of every EtherLink work session. Enforces the one-phase-per-session workflow from the project brief.
---

# EtherLink phase runner

## Rules

1. One phase per session. Do not start the next phase, even if there is time
   left. If the phase is done, stop and report.
2. Phase order is fixed: 0 Spikes → 1 Foundation → 2 Engine on loopback →
   3 Real cable discovery/transport → 4 Trust → 5 Reliability → 6 Desktop app →
   7 Release engineering → 8 After v1.0 (not committed).
3. Phase 3 cannot start until Phase 0 Spike A meets its acceptance test
   (connect within 10 s, 5 of 5 attempts, Wi-Fi on, no admin,
   `ipconfig /all` identical before and after) or a fallback rung in ADR-002 is
   chosen.
4. Phase 6 (GUI) is built last on purpose: it is a face on an engine already
   proven from the CLI on two laptops.

## Session checklist

- Read `CLAUDE.md`, the phase section of the brief, and `docs/adr/`.
- Confirm the previous phase's acceptance test passes before editing.
- Do the phase tasks, then run: `pnpm build`, `pnpm typecheck`, `pnpm test`,
  `pnpm lint`.
- Run the phase's acceptance test. Record evidence (commands, numbers) in the
  relevant doc if the brief asks for it.
- Update the status table in `README.md` and "Current status" in `CLAUDE.md`.
- Commit after the phase with a short message stating what and why.
- Stop. Do not start the next phase.
