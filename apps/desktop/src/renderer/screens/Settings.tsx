import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import type { AppStateSnapshot } from "../../shared/state.js";
import { runAction, useUi } from "../store.js";
import { Button, CloseIcon, FolderIcon, Pill, ShieldIcon } from "../ui.js";

function Switch({
  checked,
  disabled,
  label,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="inline-flex h-11 w-16 cursor-pointer items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-45"
    >
      <span
        className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors duration-200 ${
          checked ? "bg-good" : "bg-line"
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 h-6 w-6 rounded-full bg-white shadow-sm transition-transform duration-200 ${
            checked ? "translate-x-5" : "translate-x-0"
          }`}
        />
      </span>
    </button>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="text-xs font-semibold tracking-[0.14em] text-subtle uppercase">{title}</h3>
      <div className="mt-3 space-y-3">{children}</div>
    </section>
  );
}

function Row({ title, detail, children }: { title: string; detail?: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-2xl border border-line/70 bg-white/70 px-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-ink">{title}</p>
        {detail && <p className="mt-0.5 text-xs leading-relaxed text-muted">{detail}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function SettingsSheet({
  state,
  onClose,
}: {
  state: AppStateSnapshot;
  onClose: () => void;
}) {
  const showToast = useUi((store) => store.showToast);
  const [deviceName, setDeviceName] = useState(state.local.deviceName);
  const [saving, setSaving] = useState(false);
  const locked =
    state.busy || ["pairing", "offered", "transferring", "reconnecting"].includes(state.phase);

  useEffect(() => {
    setDeviceName(state.local.deviceName);
  }, [state.local.deviceName]);

  const saveName = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const trimmed = deviceName.trim();
    if (!trimmed || trimmed === state.local.deviceName) return;
    setSaving(true);
    const result = await runAction(() => window.etherlink.settingsUpdate({ deviceName: trimmed }));
    setSaving(false);
    if (result) showToast("Device name saved.");
    else setDeviceName(state.local.deviceName);
  };

  const updateSetting = async (
    payload: Parameters<typeof window.etherlink.settingsUpdate>[0],
  ): Promise<void> => {
    await runAction(() => window.etherlink.settingsUpdate(payload));
  };

  const chooseReceiveDir = async (): Promise<void> => {
    const chosen = await runAction(() => window.etherlink.chooseFolder());
    if (!chosen) return;
    if (chosen === state.settings.receiveDir) return;
    const result = await runAction(() => window.etherlink.settingsUpdate({ receiveDir: chosen }));
    if (result) showToast("Receive folder saved.");
  };

  const exportDiagnostics = async (): Promise<void> => {
    const result = await runAction(() => window.etherlink.exportDiagnostics());
    if (result?.saved && result.path) showToast(`Diagnostics saved to ${result.path}`);
  };

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
    >
      <button
        type="button"
        aria-label="Close settings"
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/25 backdrop-blur-[2px]"
      />
      <aside className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-white/70 bg-surface shadow-[0_0_60px_rgba(0,0,0,0.18)]">
        <header className="flex items-center justify-between border-b border-line/60 px-6 py-5">
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-ink">Settings</h2>
            <p className="mt-0.5 text-xs text-muted">Device, receiving, and paired laptops</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-muted transition-colors hover:bg-black/5 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <CloseIcon className="h-5 w-5" />
          </button>
        </header>

        <div className="flex-1 space-y-7 overflow-y-auto px-6 py-6">
          {locked && (
            <p className="rounded-2xl border border-warn/20 bg-warn/8 px-4 py-3 text-sm text-warn">
              Finish the current transfer to change settings.
            </p>
          )}

          <Section title="This device">
            <form onSubmit={(event) => void saveName(event)} className="space-y-2">
              <label htmlFor="device-name" className="block text-sm font-medium text-ink">
                Device name
              </label>
              <div className="flex gap-2">
                <input
                  id="device-name"
                  type="text"
                  value={deviceName}
                  maxLength={255}
                  disabled={locked}
                  onChange={(event) => setDeviceName(event.target.value)}
                  className="min-h-11 min-w-0 flex-1 rounded-2xl border border-line bg-white px-3.5 text-sm text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/25 disabled:opacity-50"
                />
                <Button
                  type="submit"
                  variant="secondary"
                  disabled={
                    locked ||
                    saving ||
                    deviceName.trim().length === 0 ||
                    deviceName.trim() === state.local.deviceName
                  }
                >
                  Save
                </Button>
              </div>
              <p className="text-xs text-muted">Shown to the other laptop when you connect.</p>
            </form>
            <div className="rounded-2xl border border-line/70 bg-white/70 px-4 py-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink">Receive folder</p>
                  <p className="mt-0.5 break-all text-xs text-muted">{state.settings.receiveDir}</p>
                </div>
                <Button
                  variant="secondary"
                  disabled={locked}
                  onClick={() => void chooseReceiveDir()}
                  className="shrink-0"
                >
                  <FolderIcon className="h-4 w-4" />
                  Choose
                </Button>
              </div>
            </div>
            <Row
              title="Start EtherLink at sign-in"
              detail="Open the app automatically when you sign in to Windows."
            >
              <Switch
                checked={state.settings.launchAtLogin}
                disabled={locked}
                label="Start EtherLink at sign-in"
                onChange={(value) => void updateSetting({ launchAtLogin: value })}
              />
            </Row>
            <Row
              title="Rename invalid file names"
              detail="Rename names Windows cannot save instead of skipping them. Review shows every change first."
            >
              <Switch
                checked={state.settings.renameInvalid}
                disabled={locked}
                label="Rename invalid file names"
                onChange={(value) => void updateSetting({ renameInvalid: value })}
              />
            </Row>
          </Section>

          <Section title="Paired laptops">
            {state.trustedDevices.length === 0 ? (
              <p className="rounded-2xl border border-line/70 bg-white/60 px-4 py-3 text-sm text-muted">
                No paired laptops yet. The first connection shows a six-digit code on both laptops.
              </p>
            ) : (
              state.trustedDevices.map((device) => (
                <Row
                  key={device.deviceId}
                  title={device.deviceName}
                  detail={`Paired ${new Date(device.pairedAt).toLocaleDateString()} · ${device.deviceId.slice(0, 8)}… · Always accept ${device.autoAccept ? "on" : "off"}`}
                >
                  <Switch
                    checked={device.autoAccept}
                    disabled={locked}
                    label={`Always accept from ${device.deviceName}`}
                    onChange={(value) => {
                      void runAction(() =>
                        window.etherlink.trustSetAutoAccept({
                          deviceId: device.deviceId,
                          autoAccept: value,
                        }),
                      );
                    }}
                  />
                </Row>
              ))
            )}
            <p className="text-xs leading-relaxed text-muted">
              <ShieldIcon className="mr-1 inline h-3.5 w-3.5 text-good" />
              Paired laptops are pinned by certificate fingerprint. First connections require the
              matching six-digit code on both laptops.
            </p>
          </Section>

          <Section title="Diagnostics">
            <div className="rounded-2xl border border-line/70 bg-white/70 px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-medium text-ink">Firewall rule</p>
                {state.firewallPresent === true && <Pill tone="good">Found</Pill>}
                {state.firewallPresent === false && <Pill tone="warn">Not found</Pill>}
                {state.firewallPresent === null && <Pill>Unknown</Pill>}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                EtherLink never changes firewall or network settings. The installer adds one
                firewall rule for TCP 47800 and UDP 47801.
              </p>
            </div>
            <Button variant="secondary" onClick={() => void exportDiagnostics()}>
              Export diagnostics
            </Button>
            <p className="text-xs text-muted">
              Saves adapter details, peer list, paired-device names, and recent app logs to a JSON
              file you choose. Private keys are never included.
            </p>
          </Section>

          <div className="border-t border-line/60 pt-4 text-xs text-subtle">
            <p>EtherLink desktop · protocol v{state.protocolVersion}</p>
            <p className="mt-1 break-all">Device ID {state.local.deviceId}</p>
          </div>
        </div>
      </aside>
    </div>
  );
}
