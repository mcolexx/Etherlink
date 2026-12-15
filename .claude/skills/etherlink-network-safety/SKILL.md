---

name: etherlink-network-safety
description: Use before any change that touches networking, adapters, firewall, ports, or settings storage. Lists the hard network rules and the before/after ipconfig check.
---

# EtherLink network safety

## Hard rules

- Never change the user's network configuration at runtime. No `netsh`, no
  static IPs, no DHCP changes, no runtime firewall edits.
- Zero admin after install. One elevation at install time for the firewall rule
  (perMachine NSIS installer); the uninstaller removes it.
- No roles. Direction is per transfer ("Sending" / "Receiving").
- No fixed subnets. Discovery uses IPv6 link-local (`fe80::/10`) over UDP
  multicast `ff02::1`, per interface, and connects by `fe80::...%<index>`.
- No string-built shell commands. `execFile` / `spawn` with an argument array
  only. Adapter names are data.
- `packages/engine` must not import Electron, `child_process`, or Windows-only
  code. OS facts come through interfaces supplied by `packages/platform-win`.
- Prefer wired adapters. Ignore virtual adapters (VPN, Hyper-V, WSL,
  VirtualBox). Read link speed read-only and warn before a transfer when the
  link is ≤ 100 Mbps.
- The install-time firewall rule is bound to the app executable, covers all
  profiles (a direct cable is an Unidentified/Public network), and is scoped to
  link-local and local-subnet remote addresses. TCP 47800, UDP 47801.

## Before/after check (required for any networking change)

Run on both laptops before and after a test session:

```powershell
ipconfig /all > before.txt
# ... run the test ...
ipconfig /all > after.txt
fc before.txt after.txt
```

The two files must be identical. Also confirm no admin prompt appeared after the
install-time one, and that `Get-NetFirewallRule -DisplayName EtherLink` shows
only the install-time rule.

## Cleanup for machines that ran the old prototype

- Ethernet adapter → IP assignment → Automatic (DHCP), or as admin:
  `netsh interface ip set address name="Ethernet" source=dhcp`
- Remove the old rule as admin: `netsh advfirewall firewall delete rule name="EtherLink_In"`

The new app never creates `EtherLink_In`.
