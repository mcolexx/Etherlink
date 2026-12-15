/** Base class for all engine errors. `code` is stable and safe to show in logs. */
export class EtherLinkError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "EtherLinkError";
    this.code = code;
  }
}

export class TransferDeclinedError extends EtherLinkError {
  constructor(reason: string) {
    super("declined", `transfer declined: ${reason}`);
    this.name = "TransferDeclinedError";
  }
}

export class TransferCancelledError extends EtherLinkError {
  constructor(reason = "cancelled") {
    super("cancelled", `transfer cancelled: ${reason}`);
    this.name = "TransferCancelledError";
  }
}

export class TransferFailedError extends EtherLinkError {
  constructor(code: string, message: string) {
    super(code, message);
    this.name = "TransferFailedError";
  }
}

export class ConnectionClosedError extends EtherLinkError {
  constructor(message = "connection closed") {
    super("connection_closed", message);
    this.name = "ConnectionClosedError";
  }
}

export class IdleTimeoutError extends EtherLinkError {
  constructor(message = "connection idle timeout") {
    super("idle_timeout", message);
    this.name = "IdleTimeoutError";
  }
}

export class ProtocolViolationError extends EtherLinkError {
  constructor(message: string) {
    super("protocol_violation", message);
    this.name = "ProtocolViolationError";
  }
}

export class PathSafetyError extends EtherLinkError {
  constructor(message: string) {
    super("path_unsafe", message);
    this.name = "PathSafetyError";
  }
}
