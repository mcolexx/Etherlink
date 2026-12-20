import { z } from "zod";
import { THEME_IDS } from "./theme.js";

export const IPC_CHANNELS = {
  getState: "etherlink:get-state",
  selectPeer: "etherlink:select-peer",
  pick: "etherlink:pick",
  chooseFolder: "etherlink:choose-folder",
  scanPath: "etherlink:scan-path",
  sendBegin: "etherlink:send-begin",
  cancelTransfer: "etherlink:cancel-transfer",
  offerRespond: "etherlink:offer-respond",
  pairingRespond: "etherlink:pairing-respond",
  settingsUpdate: "etherlink:settings-update",
  trustSetAutoAccept: "etherlink:trust-set-auto-accept",
  revealCompleted: "etherlink:reveal-completed",
  exportDiagnostics: "etherlink:export-diagnostics",
  clearResult: "etherlink:clear-result",
  themeSet: "etherlink:theme-set",
  stateEvent: "etherlink:state",
  openSettingsEvent: "etherlink:open-settings",
} as const;

export const emptyPayloadSchema = z.object({}).strict();
export type EmptyPayload = z.infer<typeof emptyPayloadSchema>;

export const selectPeerSchema = z
  .object({
    deviceId: z.string().min(1).max(128),
  })
  .strict();
export type SelectPeerInput = z.infer<typeof selectPeerSchema>;

export const pickSchema = z
  .object({
    kind: z.enum(["file", "folder"]),
  })
  .strict();
export type PickInput = z.infer<typeof pickSchema>;

export const scanPathSchema = z
  .object({
    path: z.string().trim().min(1).max(4096),
  })
  .strict();
export type ScanPathInput = z.infer<typeof scanPathSchema>;

export const sendBeginSchema = z
  .object({
    planId: z.string().min(1).max(64),
  })
  .strict();
export type SendBeginInput = z.infer<typeof sendBeginSchema>;

export const offerRespondSchema = z
  .object({
    sessionId: z.string().min(1).max(128),
    decision: z.enum(["accept", "decline", "always_accept"]),
  })
  .strict();
export type OfferRespondInput = z.infer<typeof offerRespondSchema>;

export const pairingRespondSchema = z
  .object({
    requestId: z.string().min(1).max(64),
    confirm: z.boolean(),
  })
  .strict();
export type PairingRespondInput = z.infer<typeof pairingRespondSchema>;

export const settingsUpdateSchema = z
  .object({
    deviceName: z.string().trim().min(1).max(255).optional(),
    receiveDir: z.string().trim().min(1).max(4096).optional(),
    launchAtLogin: z.boolean().optional(),
    renameInvalid: z.boolean().optional(),
    hideOnBlur: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "at least one setting is required",
  });
export type SettingsUpdateInput = z.infer<typeof settingsUpdateSchema>;

export const themeSetSchema = z
  .object({
    theme: z.enum(THEME_IDS),
  })
  .strict();
export type ThemeSetInput = z.infer<typeof themeSetSchema>;

export const trustSetAutoAcceptSchema = z
  .object({
    deviceId: z.string().min(1).max(128),
    autoAccept: z.boolean(),
  })
  .strict();
export type TrustSetAutoAcceptInput = z.infer<typeof trustSetAutoAcceptSchema>;

export interface DiagnosticsResult {
  saved: boolean;
  path: string | null;
}

/** Parse an untrusted IPC payload with a schema. Throws a plain error for the renderer. */
export function parsePayload<T>(schema: z.ZodType<T>, payload: unknown): T {
  const result = schema.safeParse(payload);
  if (!result.success) {
    const issue = result.error.issues[0];
    const where = issue?.path.length ? ` at ${issue.path.join(".")}` : "";
    throw new Error(`Invalid request${where}: ${issue?.message ?? "invalid payload"}`);
  }
  return result.data;
}
