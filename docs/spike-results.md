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

Not verified yet (needs two laptops): connect within 10 s on 5 of 5 attempts,
Wi-Fi on, VPN running, Defender firewall on, third-party AV firewall,
`ipconfig /all` identical before and after. **Spike A acceptance remains pending.**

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
