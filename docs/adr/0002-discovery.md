# ADR-002: Zero-config discovery over IPv6 link-local

- Status: Accepted (Phase 3; two-laptop Spike A retest passed 2026-12-17)
- Date: 2026-12-15

## Context

Earlier prototypes set static IPs with `netsh` and needed Wi-Fi off, admin
rights, and manual cleanup after a crash. Fixed subnets collide with real
networks (192.168.100.x is common). The new model never changes network
settings.

## Decision

Discover how the two machines can already reach each other.

1. **Primary: IPv6 link-local (`fe80::/10`).** Windows assigns link-local
   addresses automatically when a link comes up. They are on-link only, with no
   gateway or default route, so they do not compete with Wi-Fi routing.
2. **Discovery:** UDP multicast to `ff02::1`, per interface. Announcements carry
   device ID, device name, protocol version, and transfer port. The interface
   argument for multicast joins and sends must include the zone suffix
   (`%<interface-index>`). On Windows, libuv uses only that suffix as the
   interface index; a bare link-local address selects the default interface.
3. **Connect:** TCP to the peer's `fe80::...%<interface-index>` address (the
   zone suffix is required for link-local addresses; verify Node accepts it on
   Windows in Spike A).
4. **Interface selection:** prefer wired adapters, ignore virtual adapters
   (VPN, Hyper-V, WSL, VirtualBox), read link speed read-only and warn before a
   transfer when the link is 100 Mbps or slower.
5. **Fallback ladder** if Spike A fails:
   - IPv4 link-local (`169.254.x.x`) — slower to self-assign (30–60 s), still
     zero-config.
   - Guided fallback that names the likely blocker (VPN, third-party firewall,
     antivirus).
   - Last resort only: opt-in static-IP mode with a persisted "dirty" flag,
     startup reconciliation, argument-array process spawning, and a small
     elevated helper. Never the default.

## Consequences

- No `netsh`, no static IPs, no DHCP flips, no runtime firewall edits.
- A direct cable shows up as an Unidentified/Public network; the install-time
  firewall rule covers all profiles and is scoped by remote address.
- Phase 3 cannot start until Spike A meets its acceptance test (connect within
  10 s, 5 of 5 attempts, Wi-Fi on, no admin, `ipconfig /all` identical before
  and after).

## Evidence

See `docs/spike-results.md` and `scripts/spike-a-discovery.mjs`.

Local one-laptop evidence (2026-12-16, Phase 3): per-interface UDP join on
`ff02::1`, zone-suffix TCP connect to `fe80::...%4`, and a CLI transfer with
discovery only all work on a real 100 Mbps Ethernet adapter. The virtual
Hyper-V adapter is ignored (its multicast join fails with `EINVAL`). A partial
two-laptop trial (2026-12-16) showed that bare link-local interface arguments
select the Windows default interface and that a second group join fails with
`EINVAL`; Phase 3 now passes `fe80::...%<interface-index>` to
`addMembership()` and `setMulticastInterface()`. A follow-up check confirmed
that the `%zone` in a received announcement's `rinfo.address` is the local
receiving interface index (Node appends it from `sin6_scope_id`, and Windows
reports the local interface). `peerFromAnnouncement()` maps that local index to
the local adapter; remote and local interface indexes need not match. The peer
table keeps the preferred live path (wired before Wi-Fi) instead of letting a
newer wireless announcement overwrite the wired path. On 2026-12-17 the
two-laptop retest at commit `64572f9` found ROGNOVA automatically in 5 of 5
sends within the 5 s discovery timeout, selected the wired address
`fe80::f694:97cd:1b1d:e09c%4`, and verified every file; see
`docs/spike-results.md`.
