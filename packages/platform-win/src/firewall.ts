import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * Firewall facts. The rule is created ONCE at install time by the installer
 * (perMachine, one UAC prompt) and removed by the uninstaller. The app never
 * changes firewall rules at runtime.
 */
export const FIREWALL_RULE_NAME = "EtherLink";

/** Rule specification the installer applies (documented here as the source of truth). */
export const FIREWALL_RULE_SPEC = {
  displayName: FIREWALL_RULE_NAME,
  direction: "Inbound",
  profiles: "Any", // a direct cable is an Unidentified, Public-profile network
  remoteAddress: ["LocalSubnet", "fe80::/10"],
  programScoped: true,
  rules: [
    { protocol: "TCP", localPort: 47800, purpose: "file transfer" },
    { protocol: "UDP", localPort: 47801, purpose: "discovery announcements" },
  ],
} as const;

const CHECK_COMMAND =
  "if (Get-NetFirewallRule -DisplayName 'EtherLink' -ErrorAction SilentlyContinue) { 'present' } else { 'missing' }";

/** Read-only check: is the install-time firewall rule present? null when unknown (non-Windows or error). */
export async function isFirewallRulePresent(): Promise<boolean | null> {
  if (process.platform !== "win32") return null;
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", CHECK_COMMAND],
      { windowsHide: true, timeout: 15_000 },
    );
    const value = stdout.trim();
    if (value === "present") return true;
    if (value === "missing") return false;
    return null;
  } catch {
    return null;
  }
}
