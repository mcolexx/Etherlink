/**
 * Tunable flyout window numbers in one place.
 * All values are DIPs (device-independent pixels), the unit Electron uses for window bounds.
 */
export const FLYOUT_WINDOW = {
  width: 800,
  height: 600,
  /** Height of the Window Controls Overlay and the custom title bar row. */
  titleBarHeight: 46,
  /** Space between the window and the taskbar edge or tray anchor. */
  trayGap: 8,
  /** Minimum space kept between the window and the work-area edges. */
  edgeMargin: 8,
} as const;

export interface RectLike {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DisplayLike {
  bounds: RectLike;
  workArea: RectLike;
}

export interface BlurHideInput {
  enabled: boolean;
  dialogOpen: boolean;
  busy: boolean;
  focused: boolean;
  minimized: boolean;
  visible: boolean;
}

/** Auto-hide the flyout only when it is idle, not in a dialog, and actually blurred. */
export function shouldHideOnBlur(input: BlurHideInput): boolean {
  if (!input.enabled || input.dialogOpen || input.busy) return false;
  return input.visible && !input.focused && !input.minimized;
}

export interface FlyoutPlacementInput {
  trayBounds: RectLike;
  display: DisplayLike;
  width: number;
  height: number;
  gap?: number;
  margin?: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Place the flyout near the tray icon, fully inside the display work area.
 * Handles taskbars on any edge, multiple monitors, and an empty tray rect fallback.
 */
export function placeFlyout(input: FlyoutPlacementInput): { x: number; y: number } {
  const { trayBounds, display, width, height } = input;
  const gap = input.gap ?? FLYOUT_WINDOW.trayGap;
  const margin = input.margin ?? FLYOUT_WINDOW.edgeMargin;
  const { bounds, workArea } = display;
  const hasTray = trayBounds.width > 0 && trayBounds.height > 0;
  const trayCenterX = trayBounds.x + trayBounds.width / 2;
  const trayCenterY = trayBounds.y + trayBounds.height / 2;

  const taskbarTop = workArea.y > bounds.y;
  const taskbarLeft = workArea.x > bounds.x;
  const taskbarRight = workArea.x + workArea.width < bounds.x + bounds.width;
  const taskbarBottom = workArea.y + workArea.height < bounds.y + bounds.height;

  let x: number;
  let y: number;

  if (taskbarTop || taskbarBottom) {
    x = hasTray ? trayCenterX - width / 2 : workArea.x + workArea.width - width - gap;
    y = taskbarTop ? workArea.y + gap : workArea.y + workArea.height - height - gap;
  } else if (taskbarLeft || taskbarRight) {
    y = hasTray ? trayCenterY - height / 2 : workArea.y + workArea.height - height - gap;
    x = taskbarLeft ? workArea.x + gap : workArea.x + workArea.width - width - gap;
  } else if (hasTray) {
    const trayInLowerHalf = trayCenterY > bounds.y + bounds.height / 2;
    x = trayCenterX - width / 2;
    y = trayInLowerHalf ? trayBounds.y - height - gap : trayBounds.y + trayBounds.height + gap;
  } else {
    x = workArea.x + workArea.width - width - gap;
    y = workArea.y + workArea.height - height - gap;
  }

  const fitsWidth = workArea.width > width + margin * 2;
  const fitsHeight = workArea.height > height + margin * 2;
  const maxX = workArea.x + workArea.width - width - margin;
  const maxY = workArea.y + workArea.height - height - margin;

  x = fitsWidth ? clamp(x, workArea.x + margin, maxX) : workArea.x;
  y = fitsHeight ? clamp(y, workArea.y + margin, maxY) : workArea.y;

  return { x: Math.round(x), y: Math.round(y) };
}
