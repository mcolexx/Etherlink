import { motion, useReducedMotion } from "framer-motion";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import type { AppStateSnapshot } from "../../shared/state.js";
import { runAction, useUi } from "../store.js";
import type { ThemeId } from "../theme.js";
import {
  Button,
  CloseIcon,
  EASE,
  FolderIcon,
  ShieldIcon,
  SPRING_BOUNCY,
  SPRING_SOFT,
} from "../ui.js";

const THEME_OPTIONS: {
  id: ThemeId;
  label: string;
  wall: string;
  panel: string;
  line: string;
  ink: string;
  accent: string;
}[] = [
  {
    id: "light",
    label: "Light",
    wall: "#eef0f3",
    panel: "#ffffff",
    line: "#d7dbe0",
    ink: "#15181c",
    accent: "#0063cc",
  },
  {
    id: "dark",
    label: "Dark",
    wall: "#0e1114",
    panel: "#232930",
    line: "#333b44",
    ink: "#eef1f4",
    accent: "#2f7fe6",
  },
  {
    id: "light-glass",
    label: "Light glass",
    wall: "linear-gradient(140deg, #d3e1f5, #f6f8fc 55%, #cfdcee)",
    panel: "rgba(255, 255, 255, 0.66)",
    line: "rgba(255, 255, 255, 0.85)",
    ink: "#15181c",
    accent: "#0063cc",
  },
  {
    id: "dark-glass",
    label: "Dark glass",
    wall: "linear-gradient(140deg, #1d3860, #0c1118 55%, #142338)",
    panel: "rgba(30, 37, 46, 0.62)",
    line: "rgba(255, 255, 255, 0.22)",
    ink: "#f2f5f8",
    accent: "#3d8bea",
  },
];

function ThemePicker() {
  const theme = useUi((store) => store.theme);
  const setTheme = useUi((store) => store.setTheme);
  return (
    <div role="radiogroup" aria-label="Theme" className="mt-3 grid grid-cols-2 gap-2.5">
      {THEME_OPTIONS.map((option) => {
        const active = option.id === theme;
        return (
          <label
            key={option.id}
            className={`block cursor-pointer rounded-[16px] border p-2 transition-colors duration-150 ease-standard focus-within:ring-2 focus-within:ring-accent focus-within:ring-offset-2 focus-within:ring-offset-surface ${
              active ? "border-accent bg-accent/5" : "border-ink/10 bg-raised/60 hover:bg-raised"
            }`}
          >
            <input
              type="radio"
              name="etherlink-theme"
              value={option.id}
              checked={active}
              onChange={() => setTheme(option.id)}
              className="sr-only"
            />
            <span
              aria-hidden="true"
              className="block h-[54px] w-full overflow-hidden rounded-[10px] border border-ink/10"
              style={{ background: option.wall }}
            >
              <span
                className="mt-2.5 ml-2.5 flex h-full w-[70%] flex-col gap-1.5 rounded-t-[8px] border p-2"
                style={{ background: option.panel, borderColor: option.line }}
              >
                <span
                  className="block h-1.5 w-9 rounded-full"
                  style={{ background: option.accent }}
                />
                <span
                  className="block h-1.5 w-14 rounded-full opacity-50"
                  style={{ background: option.ink }}
                />
              </span>
            </span>
            <span className="mt-2 block px-0.5 text-[13px] leading-4 font-medium text-ink">
              {option.label}
            </span>
          </label>
        );
      })}
    </div>
  );
}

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
  const reduce = useReducedMotion();
  const [squash, setSquash] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const toggle = (): void => {
    if (!reduce) {
      setSquash(true);
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setSquash(false), 150);
    }
    onChange(!checked);
  };

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={toggle}
      className="inline-flex h-10 w-14 shrink-0 cursor-pointer items-center justify-center rounded-[8px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:cursor-not-allowed disabled:opacity-45"
    >
      <span
        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors duration-150 ease-standard ${
          checked ? "bg-accent" : "bg-ink/15"
        }`}
      >
        <motion.span
          className="absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow-[0_1px_2px_rgba(21,24,28,0.22)]"
          animate={{ x: checked ? 20 : 0, scaleX: squash ? 1.22 : 1, scaleY: squash ? 0.86 : 1 }}
          transition={{
            x: reduce ? { duration: 0 } : SPRING_BOUNCY,
            scaleX: { duration: reduce ? 0 : squash ? 0.12 : 0.18, ease: EASE },
            scaleY: { duration: reduce ? 0 : squash ? 0.12 : 0.18, ease: EASE },
          }}
        />
      </span>
    </button>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="font-display text-[13px] font-semibold text-muted">{title}</h3>
      <div className="mt-1">{children}</div>
    </section>
  );
}

function Row({ title, detail, children }: { title: string; detail?: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-ink/8 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-ink">{title}</p>
        {detail && <p className="mt-0.5 text-[13px] leading-5 text-muted">{detail}</p>}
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

  const asideRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const aside = asideRef.current;
    aside?.focus();
    const focusableSelector =
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !aside) return;
      const focusable = Array.from(aside.querySelectorAll<HTMLElement>(focusableSelector));
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === aside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      previous?.focus();
    };
  }, []);

  const saveName = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const trimmed = deviceName.trim();
    if (!trimmed || trimmed === state.local.deviceName) return;
    setSaving(true);
    const result = await runAction(() => window.etherlink.settingsUpdate({ deviceName: trimmed }));
    setSaving(false);
    if (result) showToast("Device name saved");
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
    if (result) showToast("Receive folder saved");
  };

  const exportDiagnostics = async (): Promise<void> => {
    const result = await runAction(() => window.etherlink.exportDiagnostics());
    if (result?.saved && result.path) showToast(`Diagnostics saved to ${result.path}`);
  };

  return (
    <>
      <button
        type="button"
        aria-label="Close settings"
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-scrim"
      />
      <motion.aside
        ref={asideRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        initial={{ x: "104%" }}
        animate={{ x: 0 }}
        exit={{ x: "104%" }}
        transition={SPRING_SOFT}
        className="el-panel el-squircle-sheet el-sheet-shadow relative z-10 ml-auto flex h-full w-full max-w-md flex-col border-l border-ink/10 bg-surface outline-none"
      >
        <header className="flex items-center justify-between border-b border-ink/10 px-6 py-4">
          <div>
            <h2 className="font-display text-[22px] leading-7 font-semibold tracking-[-0.015em] text-ink">
              Settings
            </h2>
            <p className="mt-0.5 text-[13px] text-muted">
              Appearance, device, receiving, and paired laptops
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="flex size-9 cursor-pointer items-center justify-center rounded-[10px] text-muted transition-colors duration-150 ease-standard hover:bg-ink/5 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <CloseIcon className="size-5" />
          </button>
        </header>

        <div className="flex-1 space-y-7 overflow-y-auto px-6 py-5">
          {locked && (
            <p className="border-l-2 border-warn pl-3 text-sm leading-5 text-warn">
              Finish the current transfer to change settings.
            </p>
          )}

          <Section title="Appearance">
            <div className="border-b border-ink/8 py-3">
              <p className="text-sm font-medium text-ink">Theme</p>
              <p className="mt-0.5 text-[13px] leading-5 text-muted">
                Glass adds blur and depth to the window.
              </p>
              <ThemePicker />
            </div>
          </Section>

          <Section title="This device">
            <form onSubmit={(event) => void saveName(event)} className="border-b border-ink/8 py-3">
              <label htmlFor="device-name" className="block text-sm font-medium text-ink">
                Device name
              </label>
              <div className="mt-2 flex gap-2">
                <input
                  id="device-name"
                  type="text"
                  value={deviceName}
                  maxLength={255}
                  disabled={locked}
                  onChange={(event) => setDeviceName(event.target.value)}
                  className="min-h-10 min-w-0 flex-1 rounded-[10px] border border-ink/12 bg-surface px-3 text-sm text-ink outline-none transition-colors duration-150 ease-standard focus:border-accent focus:ring-2 focus:ring-accent/25 disabled:opacity-50"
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
              <p className="mt-1.5 text-[13px] leading-5 text-muted">
                Shown to the other laptop when you connect.
              </p>
            </form>

            <div className="flex items-center justify-between gap-3 border-b border-ink/8 py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-ink">Receive folder</p>
                <p className="mt-0.5 break-all text-[13px] leading-5 text-muted">
                  {state.settings.receiveDir}
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                disabled={locked}
                onClick={() => void chooseReceiveDir()}
                className="shrink-0"
              >
                <FolderIcon className="size-4" />
                Choose
              </Button>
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
              title="Hide when the window loses focus"
              detail="Hide the flyout when you click another app. Transfers and pairing prompts keep it open."
            >
              <Switch
                checked={state.settings.hideOnBlur}
                disabled={locked}
                label="Hide when the window loses focus"
                onChange={(value) => void updateSetting({ hideOnBlur: value })}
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
              <p className="border-b border-ink/8 py-3 text-sm leading-6 text-muted">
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
            <p className="mt-3 flex items-start gap-2 text-[13px] leading-5 text-muted">
              <ShieldIcon className="mt-0.5 size-4 shrink-0 text-good" />
              <span>
                Paired laptops are pinned by certificate fingerprint. First connections require the
                matching six-digit code on both laptops.
              </span>
            </p>
          </Section>

          <Section title="Diagnostics">
            <div className="flex items-center justify-between gap-3 border-b border-ink/8 py-3">
              <p className="text-sm font-medium text-ink">Firewall rule</p>
              <span
                className={`text-[13px] font-medium ${
                  state.firewallPresent === true
                    ? "text-good"
                    : state.firewallPresent === false
                      ? "text-warn"
                      : "text-muted"
                }`}
              >
                {state.firewallPresent === true
                  ? "Found"
                  : state.firewallPresent === false
                    ? "Not found"
                    : "Unknown"}
              </span>
            </div>
            <p className="mt-3 text-[13px] leading-5 text-muted">
              EtherLink never changes firewall or network settings. The installer adds one firewall
              rule for TCP 47800 and UDP 47801.
            </p>
            <Button variant="secondary" className="mt-3" onClick={() => void exportDiagnostics()}>
              Export diagnostics
            </Button>
            <p className="mt-2 text-[13px] leading-5 text-muted">
              Saves adapter details, peer list, paired-device names, and recent app logs to a JSON
              file you choose. Private keys are never included.
            </p>
          </Section>

          <div className="border-t border-ink/10 pt-4 text-xs text-subtle">
            <p>EtherLink desktop · protocol v{state.protocolVersion}</p>
            <p className="mt-1 break-all">Device ID {state.local.deviceId}</p>
          </div>
        </div>
      </motion.aside>
    </>
  );
}
