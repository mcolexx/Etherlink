# Phase 0 spike results

Status: **scripts ready, results pending on two physical laptops.**

Run each spike between two Windows 10/11 laptops joined by one Ethernet cable.
Write raw evidence (numbers, commands, outputs) below. Nothing in `scripts/` is
production code.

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

| Scenario                | Connected? | Time to connect | Notes |
| ----------------------- | ---------- | --------------- | ----- |
| Wi-Fi on                | pending    |                 |       |
| Wi-Fi off               | pending    |                 |       |
| VPN running             | pending    |                 |       |
| Defender Firewall on    | pending    |                 |       |
| Third-party AV firewall | pending    |                 |       |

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
