# Phase 0 spike results

Status: **scripts ready, two-laptop results pending.** Local one-laptop evidence
was collected during Phase 3 on 2026-12-16; it does not replace the two-laptop
acceptance test.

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

Not verified yet (needs two laptops): connect within 10 s on 5 of 5 attempts,
Wi-Fi on, VPN running, Defender firewall on, third-party AV firewall,
`ipconfig /all` identical before and after. **Spike A acceptance remains pending.**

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

Rebuild the CLI on both laptops and repeat the two-laptop trial with Wi-Fi on
before marking Spike A as passed.

## Spike A — zero-config discovery

Script: `node scripts/spike-a-discovery.mjs` (see `--help`).
Experimental questions:

- [ ] On each laptop, list interfaces and find the Ethernet adapter's IPv6
      link-local address and interface index (Node `os.networkInterfaces()` +
      read-only PowerShell `Get-NetAdapter` / `Get-NetIPAddress`).
- [ ] Send and receive a UDP multicast announcement on `ff02::1`, bound per
      interface.
- [ ] Open a TCP connection to the peer's `fe80::...%<interface-index>`;
      confirm Node on Windows accepts the zone suffix.
- [ ] Measure time from cable-in to first successful connection.
- [ ] Repeat with Wi-Fi on, Wi-Fi off, a VPN running, Windows Defender Firewall
      on, and a third-party antivirus firewall.

### Results

| Scenario                | Connected? | Time to connect | Notes                |
| ----------------------- | ---------- | --------------- | -------------------- |
| One laptop, local link  | yes (self) | < 1 s           | Local evidence above |
| Wi-Fi on                | pending    |                 |                      |
| Wi-Fi off               | pending    |                 |                      |
| VPN running             | pending    |                 |                      |
| Defender Firewall on    | pending    |                 |                      |
| Third-party AV firewall | pending    |                 |                      |

`ipconfig /all` before: _not yet captured_
`ipconfig /all` after: _not yet captured_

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
