import type { ProblemView } from "./state.js";

export interface ProblemContext {
  direction?: "send" | "receive";
  peerName?: string | null;
}

function errorCode(error: unknown): string {
  if (error && typeof error === "object" && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return "unknown";
}

function messageText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Turn an engine error into a clear problem card with one suggested fix. */
export function problemFromError(error: unknown, context: ProblemContext = {}): ProblemView {
  const code = errorCode(error);
  const peer = context.peerName ?? "the other laptop";
  const raw = messageText(error);
  const other = context.direction === "receive" ? "sender" : "other laptop";

  switch (code) {
    case "cancelled":
      return {
        code,
        title: "Transfer cancelled",
        message: "Completed files stay saved. The partial file was removed.",
        fix: "Start the transfer again when you are ready.",
      };
    case "declined":
      return {
        code,
        title: "Transfer declined",
        message: `${peer} declined the transfer. No files were written.`,
        fix: "Ask the other person to accept the next offer.",
      };
    case "pairing_declined":
      return {
        code,
        title: "Pairing was cancelled",
        message: `The six-digit code was not confirmed on both laptops (${raw}).`,
        fix: "Try again and confirm the same code on both laptops.",
      };
    case "connect_failed":
    case "connect_timeout":
    case "connection_closed":
    case "idle_timeout":
    case "peer_not_found":
      return {
        code,
        title: "Cannot reach the other laptop",
        message: `The connection to ${peer} was lost or could not start.`,
        fix: "Check that the Ethernet cable is plugged in on both sides and that EtherLink is open on both laptops. Then try again.",
      };
    case "busy":
      return {
        code,
        title: "The other laptop is busy",
        message: `${peer} is already receiving a transfer.`,
        fix: "Wait for that transfer to finish, then try again.",
      };
    case "tls_error":
      return {
        code,
        title: "The transfer was not safe to continue",
        message:
          "Data changed in transit and failed the TLS integrity check. The transfer stopped.",
        fix: "Check the cable and link for tampering, then try again.",
      };
    case "protocol_version":
      return {
        code,
        title: "Version mismatch",
        message: "The other laptop runs a different EtherLink version.",
        fix: "Update EtherLink on both laptops to the same build, then try again.",
      };
    case "not_trusted":
      return {
        code,
        title: "Pairing is required",
        message: "The other laptop is not paired yet.",
        fix: "Try again and confirm the matching six-digit code on both laptops.",
      };
    case "insufficient_space":
      return {
        code,
        title: "Not enough free space",
        message: raw,
        fix: "Choose a receive folder with more free space or free up disk space, then try again.",
      };
    case "hash_mismatch":
    case "file_rejected":
      return {
        code,
        title: "A file failed verification",
        message: raw,
        fix: "The file was not kept. Try sending it again.",
      };
    case "settings_invalid":
    case "identity_invalid":
      return {
        code,
        title: "Could not read EtherLink data",
        message: raw,
        fix: "Check the EtherLink data folder. Keep a copy of the files before changing anything.",
      };
    case "port_in_use":
      return {
        code,
        title: "Port 47800 is already in use",
        message: "Another program or a second EtherLink window is using the transfer port.",
        fix: "Close the other EtherLink window or program that uses TCP 47800, then reopen EtherLink.",
      };
    case "no_adapter":
      return {
        code,
        title: "No Ethernet adapter found",
        message:
          "EtherLink could not find a wired Ethernet adapter with an IPv6 link-local address.",
        fix: "Plug in the Ethernet cable and check that the adapter is enabled. Wi-Fi cannot be used for discovery.",
      };
    default:
      return {
        code,
        title: "Something went wrong",
        message: raw || `The transfer with ${other} failed.`,
        fix: "Check the cable and try again. If it keeps failing, export diagnostics from Settings.",
      };
  }
}
