# Phase 0 spike results

Status: **Spike A discovery acceptance met on two laptops (2026-12-17). Phase 4
pairing and trusted reconnection passed on two laptops (2026-12-19). Phase 5
cable-pull recovery passed on a 61.6 GB dataset; the planned 80 GB target and
Spike B throughput measurements remain pending.** The receiver's
`ipconfig /all` snapshots from the 2026-12-19 run were taken in different
network states and need a controlled repeat to verify byte-for-byte equality.
Local one-laptop evidence was collected during Phase 3 on 2026-12-16; the
two-laptop retests are recorded below.

Run each spike between two Windows 10/11 laptops joined by one Ethernet cable.
Write raw evidence (numbers, commands, outputs) below. Nothing in `scripts/` is
production code.

## Local one-laptop evidence (2026-12-16)

One Windows 11 laptop, no second laptop available. Ethernet adapter: 100 Mbps,
interface index 4, `fe80::3b00:1e0b:1fe9:c47b%4`. Wi-Fi disconnected. Hyper-V
`vEthernet (Default Switch)` present (virtual, ignored by discovery). Node v24.21.0.

Commands and results:

- `node scripts/spike-a-discovery.mjs interfaces` ->
  `Ethernet: fe80::3b00:1e0b:1fe9:c47b%4 · 100 Mbps · 802.3 · Up` and
  `vEthernet (Default Switch): fe80::95b1:8e23:7294:9c36%35 · 10 Gbps · 802.3 · Up`.
- UDP join `ff02::1`: succeeded on `Ethernet`; failed on `vEthernet (Default Switch)`
  with `addMembership EINVAL`. Discovery ignores virtual adapters for this reason.
- UDP announce/listen on this laptop: announcements from `THIS-PC` were received on
  Ethernet with sender address `fe80::3b00:1e0b:1fe9:c47b%4`.
- TCP connect to `fe80::3b00:1e0b:1fe9:c47b%4`: Node accepts the zone suffix. A
  server bound to `::` accepted the connection (`connected`).
- CLI end-to-end using discovery only (no `--host`), two processes on one laptop:
  `receive --port 47800 --dir <temp> --auto-accept` and `send "<temp>/Test Folder"`.
  Sender discovered the peer at `fe80::3b00:1e0b:1fe9:c47b%4:47800`, printed the
  100 Mbps slow-link warning, and sent 2 files (300 KB). SHA-256 hashes matched on
  both sides and the receiver verified both files.
- No network settings were changed and no admin prompt appeared.

## Partial two-laptop trial (2026-12-16; acceptance not met)

Sender: `Adolla`; wired Ethernet interface index 4, link-local address
`fe80::3b00:1e0b:1fe9:c47b%4`, link speed 1 Gbps. Wi-Fi was also enabled
during the later trial.

Receiver: `ROGNOVA`; Ethernet interface index 10, address
`fe80::f694:97cd:1b1d:e09c%10`, and Ethernet 3 interface index 17, address
`fe80::4778:8ddd:a8d0:4ca3%17`; both reported 1 Gbps. Wi-Fi was enabled.

- Receiver ran `node apps/cli/dist/index.js receive --port 47800 --dir C:\EtherLinkReceived --auto-accept`.
- Receiver discovery joined `ff02::1` on `Ethernet`; joins failed with `addMembership EINVAL` on `Ethernet 3` and Wi-Fi.
- Sender discovery did not find a peer within 5 seconds. Its Wi-Fi multicast join also failed with `addMembership EINVAL`; no Ethernet join warning was reported.
- Direct TCP to `fe80::4778:8ddd:a8d0:4ca3%4` timed out.
- Direct TCP to `fe80::f694:97cd:1b1d:e09c%4` succeeded. One 16-byte file was transferred and verified at `C:\EtherLinkReceived\Attempt1`.
- Sending again without `--host` still did not discover the receiver.

Result: direct IPv6 TCP transfer works on the receiver's `Ethernet` path, but
automatic discovery has not succeeded. This does not meet the two-laptop
acceptance test and is not a 5/5 result. The receiver's `Ethernet 3` address
did not accept the direct connection in this attempt.

The sender's saved `ipconfig /all` snapshots are not identical. In `before.txt`,
Wi-Fi was disconnected and Ethernet had IPv4 `192.168.0.101`; in `after.txt`,
Wi-Fi was connected and Ethernet had an autoconfigured IPv4 address
`169.254.49.83`. Because the adapter states differed between captures, this
does not establish that EtherLink changed network settings. Repeat the
before/after comparison with the cable and Wi-Fi in the same state for both
captures. A receiver `before.txt` was captured, but no matching receiver
`after.txt` was provided. The no-admin requirement was not conclusively
verified for this trial.

These items needed a retest. The 2026-12-17 retest below passed the acceptance
items; VPN, Wi-Fi-off, Defender, and third-party firewall scenarios were not
recorded in that retest.

### Discovery root cause and fix (2026-12-16)

On Windows, Node passes multicast socket interface arguments to libuv. libuv
parses the argument as an IPv6 address and uses only its zone suffix
(`%<interface-index>`) as the interface index. It does not match the address to
an adapter. Phase 3 passed bare link-local addresses (`fe80::...`) to
`addMembership()` and `setMulticastInterface()`. The zone was 0, so Windows used
the default interface for the group join and for every announcement send.
A second join on the same group with interface 0 failed with EINVAL, which
explains the joins on `Ethernet 3` and Wi-Fi. The one-laptop test passed because
the laptop had only one usable adapter and the default interface was that
adapter.

The fix adds `formatInterfaceSelector()` in `packages/engine/src/discovery.ts`.
Both `addMembership()` and `setMulticastInterface()` now get
`fe80::...%<local-interface-index>` for each adapter. A regression test in
`packages/engine/test/discovery.test.ts` checks that two adapters with different
interface indexes (10 and 17) get their own membership and send interface.

Local check (same laptop, Ethernet index 4 and Wi-Fi index 17): a multicast
packet sent with `setMulticastInterface("fe80::...%17")` arrives only at a
socket joined on Wi-Fi with `%17`, and a packet sent with `%4` arrives only at
the socket joined on Ethernet with `%4`. A sender with a bare link-local
address sends on the default interface, not on the selected adapter.

After the fix, a CLI discovery run from Adolla found the running receiver on
ROGNOVA over Wi-Fi (`fe80::63be:5018:6536:dcf6%17:47800`) and transferred 2
test files (146 KB), all verified. The sender picked Wi-Fi, not Ethernet, so
this does not confirm the cable path.

### Follow-up investigation and peer path fix (2026-12-16)

Checked again against the Windows libuv source and Node v24 source:

- `uv__udp_set_membership6` and `uv_udp_set_multicast_interface` parse the
  interface argument with `uv_ip6_addr` and use only `sin6_scope_id` as the
  interface index. Both functions receive the scoped selector
  `fe80::...%<local-interface-index>` correctly.
- On receive, Node builds `rinfo.address` with a `%<zone>` suffix from the
  packet's `sin6_scope_id`. On Windows the zone text is the numeric interface
  index, and Windows sets `sin6_scope_id` to the **local receiving interface**.
  It is not the sender's interface index. So an announcement from ROGNOVA
  Ethernet (remote index 10) arriving on Adolla Ethernet (local index 4) has
  `rinfo.address = fe80::f694:97cd:1b1d:e09c%4`, and
  `peerFromAnnouncement` maps `%4` to Adolla Ethernet correctly. Sender and
  receiver interface indexes do not need to match.
- Local raw socket check (same laptop, Node v24.21.0): one UDP6 socket bound to
  `::` joined `ff02::1` with `fe80::3b00:1e0b:1fe9:c47b%4` (Ethernet) and
  `fe80::95b1:8e23:7294:9c36%35` (used only as a second local link). Both joins
  succeeded, scoped sends arrived only on the matching interface, and `rinfo`
  carried `%4` and `%35`. A socket joined only on Ethernet did not receive the
  packet sent on the other link.
- Local `UdpDiscoveryService` check with the same two links found a selection
  defect: when one device announced on both its wired and non-wired adapters,
  the last announcement overwrote the peer entry. `peers()` flipped between
  `%4` and `%35` each interval and `onPeer` fired twice per cycle. That lets a
  sender pick Wi-Fi even when the cable path is live, against ADR-002's
  wired-first rule.

The service now keeps the live peer path on the preferred adapter (wired
adapters come first in the usable-adapter order). A lower-priority path does
not overwrite or refresh that entry; if the preferred path stops announcing,
it expires after the peer TTL and the other path can take over. New tests in
`packages/engine/test/discovery.test.ts` cover the observed sender indexes
4 and 17, receiver indexes 10, 17 and 8, missing and unmatched scopes, and wired
preference over Wi-Fi.

The existing scope checks remain: a missing or unknown scope on a machine with
more than one usable adapter is ignored and not mapped to a guessed adapter; a
machine with only one usable adapter still maps a missing scope to that adapter,
because the service only joins the group on usable adapters.

The CLI was rebuilt on both laptops and the two-laptop trial was repeated on
2026-12-17; the result is below.

## Two-laptop acceptance retest (2026-12-17)

Tested checkout: commit `64572f9970cac7bc9adbeaad36605684c7c644ae`
("Fix scoped discovery and prefer wired peer path") on both laptops, per the
user's report. Sender: Adolla. Receiver: ROGNOVA, running
`receive --port 47800 --dir C:\EtherLinkReceived --auto-accept`.

- Automatic discovery: 5 of 5 `send` attempts without `--host` found ROGNOVA.
  Each selected the receiver's Ethernet address
  `fe80::f694:97cd:1b1d:e09c%4` and ended with all files verified. The sender
  discovery timeout was 5 s and each attempt succeeded within it, under the
  10 s acceptance limit.
- Sender `ipconfig /all`: `cmd /c fc /b before.txt after.txt` reports no
  differences (exit 0). Both snapshots show host Adolla, with Wi-Fi connected
  and the same Ethernet and Wi-Fi state. The updated snapshots exist only as
  local working-tree edits (`before.txt`, `after.txt`); they are not committed.
- Workspace checks on the tested checkout: `pnpm build`, `pnpm typecheck`,
  `pnpm test` (120 tests, including 19 discovery tests), and `pnpm lint`
  passed.
- Receiver evidence: ROGNOVA's matching `before.txt`/`after.txt`, its
  `git rev-parse HEAD` output, and confirmation of Wi-Fi and no-admin state
  were confirmed as passed by the user. The receiver snapshot files will be
  added to the repository later.

Result: Spike A acceptance items are met. Phase 3 is accepted; Phase 4 starts in
a separate session.

## Two-laptop Phase 4 and Phase 5 retest (2026-12-19)

Tested commit: `7dc571c44918a32f0d0a8dd7d3888d1e05806005` on both laptops,
per the user's report. Sender: Adolla (`C:\product\EtherLink`). Receiver:
ROGNOVA (`M:\test\Etherlink`).

### Phase 4 — pairing and trusted reconnection

- First connection displayed the matching six-digit code `644048` on both
  laptops. The peer was ROGNOVA
  (`5801014b-2831-4711-b74a-3b2861f3d58b`) at
  `fe80::f694:97cd:1b1d:e09c%4:47800`.
- The initial `hello.txt` payload (20 B) transferred and verified.
- A follow-up transfer using the same per-laptop data directories completed
  without asking users to pair again. This confirms trust persistence for the
  tested devices.

Result: the two-laptop Phase 4 pairing and trusted-reconnection flow passed.

### Phase 5 — cable-pull recovery

- Source: `D:\EA Sports FC 27`; 451 files, reported as 61.6 GB.
- The Ethernet cable was unplugged at approximately 62–63% progress and
  reconnected promptly. Both CLI processes remained running; the receiver was
  not restarted.
- The sender logged `Connection lost`, retried (attempts 5–12), reconnected
  within the retry window, and resumed at 63% (`186/451` files, reported
  speed 110 MB/s).
- Final sender output reported `Sending 100% · 451/451 files`, `Sent 450 files
  (61.6 GB) in 13 min 15 s · all verified`, and `Resumed: 187 file(s) were
  already on the receiver.`

Result: cable-pull recovery and final verification passed on the reported
61.6 GB dataset. This run was smaller than the planned 80 GB acceptance size.
The reported counters (451/451 progress, 450 sent, 187 resumed) are recorded
as provided; the update did not include a skip count to reconcile them.

### Network snapshots and remaining evidence

- Sender: `fc.exe /b sender-before.txt sender-after.txt` reported
  `FC: no differences encountered`.
- Receiver: `fc.exe /b` reported differences. The before snapshot was captured
  with Ethernet disconnected and an older Wi-Fi DHCP lease; the after snapshot
  was captured with Ethernet connected and a renewed Wi-Fi lease. The user
  reports `Compare-Object` found no leftover static IP or altered adapter
  settings. Because the adapter and lease states differed, these files do not
  prove byte-for-byte equality or conclusively establish an unchanged network
  configuration. Repeat the receiver snapshots with the cable and Wi-Fi in the
  same state before and after.
- Admin-prompt status was not included in the test report.
- Both laptops reportedly used the same commit; no raw terminal logs or
  receiver snapshot files were added to the repository in this update.

## Spike A — zero-config discovery

Script: `node scripts/spike-a-discovery.mjs` (see `--help`).
Experimental questions:

- [x] On each laptop, list interfaces and find the Ethernet adapter's IPv6
      link-local address and interface index (Node `os.networkInterfaces()` +
      read-only PowerShell `Get-NetAdapter` / `Get-NetIPAddress`).
- [x] Send and receive a UDP multicast announcement on `ff02::1`, bound per
      interface.
- [x] Open a TCP connection to the peer's `fe80::...%<interface-index>`;
      confirm Node on Windows accepts the zone suffix.
- [x] Measure time from cable-in to first successful connection.
- [ ] Repeat with Wi-Fi on, Wi-Fi off, a VPN running, Windows Defender Firewall
      on, and a third-party antivirus firewall. (Wi-Fi on: passed 2026-12-17;
      other scenarios pending.)

### Results

| Scenario                | Connected? | Time to connect | Notes                |
| ----------------------- | ---------- | --------------- | -------------------- |
| One laptop, local link  | yes (self) | < 1 s           | Local evidence above |
| Two laptops, Wi-Fi on   | yes, 5/5   | within 5 s      | 2026-12-17 retest    |
| Wi-Fi off               | pending    |                 |                      |
| VPN running             | pending    |                 |                      |
| Defender Firewall on    | pending    |                 |                      |
| Third-party AV firewall | pending    |                 |                      |

`ipconfig /all` before (Adolla): `before.txt` (identical to `after.txt` by `fc /b`)
`ipconfig /all` after (Adolla): `after.txt`
ROGNOVA before/after snapshots: to be added later

**Acceptance:** connects within 10 seconds, 5 out of 5 attempts, Wi-Fi on, no
admin prompt, `ipconfig /all` identical before and after.

**Decision gate:** if Spike A fails, choose a rung of the fallback ladder in
ADR-002 before Phase 3.

## Spike B — throughput ceiling

Script: `node scripts/spike-b-throughput.mjs`.
Experimental questions:

- [ ] Raw TCP between the two laptops with no disk: how close to 110 MB/s on a
      gigabit link?
- [ ] Sequential write speed to each laptop's SSD for 80 GB: when does the
      write cache fall off? (watch for the QLC cliff)
- [ ] Per-file overhead: 100,000 small files versus one large file.
- [ ] TLS overhead (AES-GCM) versus plain TCP.

### Results

| Test                                        | Result  | Notes |
| ------------------------------------------- | ------- | ----- |
| Raw TCP, 1 Gbps link                        | pending |       |
| SSD sequential write (80 GB)                | pending |       |
| 100,000 small files                         | pending |       |
| TLS 1.3 vs plain TCP                        | pending |       |
| Raw TCP, 100 Mbps cable                     | pending |       |
| CPU use during transfer (sender / receiver) | pending |       |

Hardware used: _to fill in_ (CPU, SSD model, NIC, cable category, switch or
direct cable).
