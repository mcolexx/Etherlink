# EtherLink — Re-engineered Build Plan (v0.2 → v1.0)

Plug in a cable, open the app on both laptops, drop a folder. No Wi-Fi switching, no static IPs, no admin prompts, nothing to revert afterward.

## 1. The problem we are actually solving

The first build automated the manual Windows ritual: turn Wi-Fi off, set static IPs on both laptops, share files, then revert everything by hand. v0.1 automated the clicking but kept the same model, so it still changes the user's network, still needs admin, and still leaves a mess if it crashes.

The re-engineered goal is to remove the need to change the network at all. Instead of configuring the machine so the transfer can work, the app discovers how the two machines can already reach each other and uses that.

**North-star experience:** two laptops, one cable, both apps open. Within about 10 seconds each screen says "Connected to JOHN-PC · 1 Gbps". Either person drops files. The other accepts. It finishes verified. The user's network settings are exactly as they were before.

## 2. Design principles

- **Never touch the user's network settings at runtime.** No `netsh`, no static IPs, no DHCP flips. If we never change it, we never have to restore it.
- **Zero admin after install.** One elevation at install time for the firewall rule, never again.
- **No roles.** Whoever drops files is the sender for that transfer. The UI says "Sending" or "Receiving" per transfer, not per device.
- **Safe by default.** Nothing lands on a disk without the owner's accept, and everything is verified.
- **Resumable.** An 80 GB transfer must survive a bumped cable.
- **Honest.** Real speed, real errors, and clear explanations when something is wrong (slow cable, blocked firewall, no space).
- **Engine is separate from UI and from the OS.** The transfer core knows nothing about Electron or Windows, so Mac, Linux and a CLI can reuse it.

## 3. Target architecture

The system splits into four layers, each with one job:

- **Renderer (React UI):** pure view and state machine. No Node access. Talks only through the typed preload bridge.
- **Main process (Electron shell):** window, tray, notifications, sleep inhibition, IPC validation. Owns no transfer logic.
- **Core engine (platform-agnostic TypeScript package):** discovery, pairing, protocol, scanning, transfer, hashing, resume. Testable on loopback with no UI.
- **Platform adapters (Windows first):** adapter enumeration, link speed, firewall checks, default paths. Read-only where possible.

Suggested monorepo layout: `packages/protocol` (message types, framing, Zod schemas), `packages/engine`, `packages/platform-win`, `apps/desktop`, `apps/cli`. The CLI becomes a thin client of the same engine, which fixes the CLI compatibility problem permanently.

The v0.1 security work stays: sandboxed renderer, context isolation, Zod on every IPC payload, and the existing path-safety rules (`isSafeRelativePath`). Those carry over unchanged.

## 4. Phase 0 — The make-or-break spike (do this first)

Everything below depends on one assumption: two Windows laptops on a direct cable can find and reach each other with no configuration, while Wi-Fi stays on. Prove it before building on it.

**The experiment (a tiny Node script, one afternoon):**

- On each laptop, list network interfaces and find the Ethernet adapter's IPv6 link-local address (`fe80::…`) and its interface index.
- Send and receive a UDP multicast announcement on `ff02::1` (all-nodes, link-local) bound per interface.
- Open a TCP connection to the peer's `fe80::…%<interface-index>` address. Link-local addresses need the zone suffix, and Node on Windows accepts it, but verify.
- Measure time from cable-in to first successful connect.
- Repeat with Wi-Fi on, Wi-Fi off, a VPN running, Windows Defender Firewall on, and a third-party antivirus firewall.

**Why this should also fix the Wi-Fi problem (likely, not guaranteed):** a link-local address is on-link only. It has no gateway and no default route, so it does not compete with Wi-Fi for internet routing. A static 192.168.x.x address can collide with the Wi-Fi subnet and confuse routing, which is probably why the first build needed Wi-Fi off. The spike will confirm or refute this.

**Pass criteria:** connected within 10 seconds of the link coming up, 5 out of 5 attempts, Wi-Fi left on.

**Fallback ladder if it fails:**

1. IPv4 link-local (169.254.x.x). Windows can take 30 to 60 seconds to self-assign this when DHCP fails, so it is slower but still zero-config.
2. A "guided" fallback that tells the user what is blocking (VPN, firewall) and how to fix it.
3. Last resort only: the v0.1 static-IP flow, rebuilt safely (crash-recovery flag, startup reconciliation, `execFile`, helper process for elevation). This would be opt-in, never the default.

**Decision gate:** if Phase 0 passes, large parts of the old safety list (crash recovery for static IPs, running the app as admin) become unnecessary, which is the best possible outcome.

## 5. Phase 1 — Safety nets that survive the redesign

These fixes are valuable no matter what the transport becomes, so they can run in parallel with the spike:

- **Collision handling:** auto-rename Explorer-style (`photo.jpg` becomes `photo (1).jpg`). Never overwrite.
- **Disk-space preflight:** receiver checks free space against total size before accepting, with a margin.
- **Skip-and-report preflight:** if some files fail name checks (reserved names, trailing dots, bad characters), show a list and offer skip or rename, instead of rejecting the whole batch.
- **Verify the receiver timeout is idle-based** (`socket.setTimeout` semantics), by sending a multi-GB file once.
- **Shell hygiene:** any remaining PowerShell or system-command call uses `execFile` with an args array, never string-built commands.
- **Tell the user about skipped symlinks and locked files** instead of skipping silently.
- **Legacy cleanup:** on first launch of the new version, detect and offer to revert a leftover static IP and the old `EtherLink_In` firewall rule from v0.1. Your own machines almost certainly have these.

**Acceptance:** an 80 GB folder with deliberately awkward files (reserved names, duplicates, a locked file, a symlink) completes, with a clear report of what was skipped.

## 6. Phase 2 — Zero-config transport and discovery

- **Discovery service:** announce and listen over IPv6 multicast per interface. Each announcement carries a device ID, device name, protocol version, and listening port.
- **Peer list in core state:** peers appear and disappear as cables are plugged and unplugged, with an explicit state: searching, found, connecting, connected, lost.
- **Interface selection:** prefer wired links. Ignore virtual adapters (VPN, Hyper-V, WSL, VirtualBox), which are a common source of confusing duplicates.
- **Link speed read-only:** read adapter speed through a read-only query (no admin needed) and surface the "100 Mbps, check your cable" warning before any transfer starts.
- **Firewall at install time:** the installer (perMachine, one UAC prompt) adds an inbound rule for the app's executable, TCP port 5000 and the discovery UDP port, scoped to link-local and local subnet remote addresses only, on all profiles (a direct cable shows up as an Unidentified, Public-profile network on Windows). No runtime firewall changes.
- **Remove roles from the entire product.** The sidebar role selector, the fixed .1 and .2 addressing, and the "Select a role" labels all go away.

**Acceptance:** two laptops, cable in, both apps open. Peer shown in under 10 seconds with Wi-Fi on, no admin prompt, no network setting changed (verified by comparing `ipconfig /all` before and after).

## 7. Phase 3 — Protocol v2 and trust

**Transport security:** TLS 1.3 over the TCP connection, with a self-signed certificate generated per device on first run. Pairing pins each side's certificate fingerprint, the same model used by Syncthing and LocalSend.

**Pairing (first connection only):**

- Both devices derive the same six-digit code from the TLS 1.3 exporter for that connection and both certificate fingerprints, then display it. Do not derive the code from public certificate fingerprints alone.
- Both users confirm the codes match. This defeats anyone impersonating a device on the same network.
- On success, the device is stored as trusted. Later connections skip pairing and verify the pinned fingerprint silently.

**Message flow (control messages are length-prefixed frames, versioned):**

- `HELLO`: protocol version, device ID, device name, capabilities.
- `OFFER`: file count, total size, top-level name, plus the manifest streamed in chunks (replaces the current single 1 MiB JSON manifest, which caps at 100k files).
- `ACCEPT` or `DECLINE`: with destination free space and a session ID.
- `FILE_START` / data chunks / `FILE_END`: with a hash on `FILE_END`.
- `PROGRESS` / `HEARTBEAT`: every 2 seconds, so a dead link is noticed quickly.
- `CANCEL`: an explicit message, so a user cancel is distinguishable from a cable pull.
- `RESUME_STATE`: list of completed files after a reconnect.

**Accept prompt:** "MAXX-LAPTOP wants to send 41,203 files (80.2 GB) to D:\\Received. Free space: 212 GB." Buttons: Accept, Decline, and "Always accept from this device" for trusted peers.

**Version negotiation:** `HELLO` carries a protocol version from day one. Once real users have builds, the wire format cannot change without a negotiation path.

**CLI compatibility decision:** either keep a legacy `ELNK` handler for the old CLI during a transition window, or declare protocol v2 a clean break and ship the new CLI from the same engine. A clean break is simpler and safer, given the CLI has very few users.

**Acceptance:** an unpaired device cannot send file payload bytes or cause file writes before both users confirm pairing (TLS handshake and control bytes are expected). Tampering with a byte in transit makes the transfer fail loudly.

## 8. Phase 4 — Transfer engine reliability

- **Per-file hashing:** SHA-256 (built into Node, hardware-accelerated on modern CPUs, far faster than a 1 Gbps link needs). Receiver compares at `FILE_END` and only then commits.
- **Durable commit:** write to the temp part file, `fsync`, then atomic rename, so a power loss cannot leave a truncated "completed" file.
- **Resume journal:** the receiver keeps a small session journal of completed files and hashes. After a reconnect, completed files are skipped and only the in-flight file restarts. Later upgrade: offset-based resume for huge single files.
- **Sleep inhibition:** hold `powerSaveBlocker` (prevent app suspension) for the duration of a transfer. Sleep mid-transfer is the most common way to lose a big copy.
- **Throughput pipeline:** read ahead on the sender so the link never waits on disk, and open a small number of files concurrently for folders of many small files, since per-file overhead dominates.
- **Receiver write pacing:** adaptive pacing for sustained writes, so consumer SSDs (especially QLC) do not fall off a cliff when the cache fills. This is where your earlier pacing work plugs in.
- **Unicode and path handling:** normalize NFC/NFD for macOS-origin names, and handle Windows long paths (the 260-character limit) with the extended-length prefix.
- **Source changes mid-send:** if a file's size or modified time changes between scan and read, retry once and then report it as skipped, rather than failing the whole transfer.
- **Metadata:** preserve modified timestamps at minimum.

**Acceptance:** pull the cable at 62% of an 80 GB transfer and plug it back in. The transfer resumes, only the in-flight file restarts, and the final report says "all verified".

## 9. Phase 5 — UI rebuild (after the engine is stable)

The UI is rebuilt last because Phases 2 and 3 delete its biggest elements (the role sidebar and the IP display). Building it first would be wasted work.

**One state machine drives the whole app:** searching, found, pairing, connected, offered, transferring, reconnecting, complete, failed. Every screen is a function of that state.

**Screens:**

- **Home / connected:** two-device visual (this laptop, a connection line, the peer), with the line animating while searching and going solid when connected. Device names primary, IPs hidden behind a detail view. A big drop zone across the whole window, with Send Files and Send Folder as secondary actions.
- **Pairing:** the matching code, large and calm.
- **Offer review (sender):** the scan summary, with the skip-and-report panel for problem files.
- **Incoming prompt (receiver):** accept, decline, destination, free space.
- **Transfer:** current file, files done out of total, real speed against link max, ETA, pause and cancel.
- **Complete:** verified summary and "Show in folder".
- **Settings:** device name, default receive folder, auto-accept trusted devices, launch at login, diagnostics export.
- **Problem states:** unplugged cable, slow link, firewall blocked, peer not found. Each one explains the cause and offers one clear fix.

**Visual language:** the Apple-inspired design standard from your rebrand, applied through a small set of design tokens. Fix the contrast and tap-target issues from the earlier review. The mascot and playful microcopy layer stays deferred until the product is solid.

## 10. Phase 6 — Release engineering (needed before going public)

- **Installer:** electron-builder (NSIS), perMachine install for the firewall rule, clean uninstall that removes the rule.
- **Code signing:** an unsigned installer triggers Windows SmartScreen warnings, which kills trust for a networking tool. Budget for a certificate, or look at Azure Trusted Signing.
- **Auto-update:** electron-updater, with a signed update feed.
- **Electron hardening:** strict CSP, Electron fuses, no remote content, navigation guards (already in place).
- **Diagnostics:** local log file with an "Export diagnostics" button that bundles logs, adapter list and link state, so you can support users remotely. Optional, opt-in crash reporting.
- **Download site:** a marketable landing page with the download link, built to the new design standard.

## 11. Testing strategy

- **Unit tests:** path-safety rules, protocol framing (including fuzzing malformed frames), manifest validation, collision renaming.
- **Engine integration tests on loopback:** full transfers with a fault-injecting proxy that drops connections, stalls, and corrupts bytes, to exercise resume and hash verification.
- **Two-machine test matrix (manual, per release):** Wi-Fi on and off, VPN on, 100 Mbps and 1 Gbps cables, sleep during transfer, cable pull and replug, disk full, 80 GB single folder, 100,000 small files, long paths, Unicode names, locked files, antivirus active.
- **Benchmark harness:** a repeatable script that reports MB/s and CPU use, so performance regressions are caught.
- **CI:** lint, type-check and unit and loopback tests on every push.

## 12. Risks

- **Link-local discovery is unreliable on some adapters or drivers.** Mitigation: Phase 0 spike, with the fallback ladder in place.
- **VPNs, third-party firewalls and antivirus block multicast or the port.** Mitigation: clear problem-state UI that identifies the blocker, plus a diagnostics export.
- **Windows network profile quirks** (Public vs Private for direct cables). Mitigation: firewall rule covers all profiles, scoped by remote address.
- **Unsigned builds trigger SmartScreen.** Mitigation: signing in Phase 6, before any public link goes out.
- **QLC SSD write cliff on the receiver.** Mitigation: write pacing and an honest speed display.
- **Encryption overhead on faster links** (2.5 or 10 GbE). Mitigation: AES-GCM is fast on modern CPUs; benchmark before adding any toggle.
- **Scope creep.** Mitigation: Windows-to-Windows over Ethernet only until v1.0 ships.

## 13. Open decisions for you

1. **CLI:** clean break with a new CLI on the shared engine, or a compatibility window for the old one?
2. **Encryption:** always on (recommended), or a user toggle?
3. **Resume granularity:** per-file for v1.0, offset-based later?
4. **Minimum Windows version:** Windows 10 and 11 only?
5. **Always-running mode:** tray icon so the app can receive in the background, or foreground only?
6. **Auto-accept default:** off for new devices, on only after the user opts in per device.

## 14. Definition of done for v1.0

- Time to "Connected" under 10 seconds with Wi-Fi left on.
- Zero admin prompts after install, and zero network settings changed (verified by before/after `ipconfig /all`).
- An 80 GB folder transfers end to end with every file hash-verified, at 90% or more of the link's real throughput on a 1 Gbps cable.
- A cable pull mid-transfer resumes with only the in-flight file restarting.
- An unpaired device cannot deliver a single byte.
- Uninstall removes everything the installer added.
- Signed installer, working auto-update, exportable diagnostics.

## 15. How to execute with Claude Code

Run one phase per session. Each session gets three things pasted in: the phase section from this plan, its acceptance test, and the rule "do not start the next phase". Commit after each phase. Do Phase 0 before anything else, since its result decides what Phase 1's network-related items are worth keeping.

Suggested order: Phase 0 (spike) alongside Phase 1 (safety nets), then 2, 3, 4, 5, 6.
