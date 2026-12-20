import { describe, expect, it } from "vitest";
import {
  FLYOUT_WINDOW,
  placeFlyout,
  type RectLike,
  shouldHideOnBlur,
} from "../src/shared/window.js";

const width = FLYOUT_WINDOW.width;
const height = FLYOUT_WINDOW.height;

const bottomTaskbarDisplay = {
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 0, y: 0, width: 1920, height: 1040 },
};
const topTaskbarDisplay = {
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 0, y: 40, width: 1920, height: 1040 },
};
const leftTaskbarDisplay = {
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 48, y: 0, width: 1872, height: 1080 },
};
const rightTaskbarDisplay = {
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 0, y: 0, width: 1872, height: 1080 },
};

const tray: RectLike = { x: 1800, y: 1048, width: 24, height: 24 };

describe("shouldHideOnBlur", () => {
  const idle = {
    enabled: true,
    dialogOpen: false,
    busy: false,
    focused: false,
    minimized: false,
    visible: true,
  };

  it("hides an idle, unfocused, visible flyout", () => {
    expect(shouldHideOnBlur(idle)).toBe(true);
  });

  it("keeps the flyout open for transfers, pairing, and native dialogs", () => {
    expect(shouldHideOnBlur({ ...idle, busy: true })).toBe(false);
    expect(shouldHideOnBlur({ ...idle, dialogOpen: true })).toBe(false);
  });

  it("stays open when disabled, focused, minimized, or hidden", () => {
    expect(shouldHideOnBlur({ ...idle, enabled: false })).toBe(false);
    expect(shouldHideOnBlur({ ...idle, focused: true })).toBe(false);
    expect(shouldHideOnBlur({ ...idle, minimized: true })).toBe(false);
    expect(shouldHideOnBlur({ ...idle, visible: false })).toBe(false);
  });
});

describe("placeFlyout", () => {
  it("sits above a bottom taskbar, centered on the tray", () => {
    expect(placeFlyout({ trayBounds: tray, display: bottomTaskbarDisplay, width, height })).toEqual(
      {
        x: 1920 - width - 8,
        y: 1040 - height - 8,
      },
    );
  });

  it("sits below a top taskbar", () => {
    const topTray = { x: 60, y: 8, width: 24, height: 24 };
    expect(placeFlyout({ trayBounds: topTray, display: topTaskbarDisplay, width, height })).toEqual(
      {
        x: 8,
        y: 40 + 8,
      },
    );
  });

  it("sits inside a left taskbar and clamps vertically", () => {
    const sideTray = { x: 12, y: 1030, width: 24, height: 24 };
    expect(
      placeFlyout({ trayBounds: sideTray, display: leftTaskbarDisplay, width, height }),
    ).toEqual({
      x: 48 + 8,
      y: 1080 - height - 8,
    });
  });

  it("sits inside a right taskbar and clamps vertically", () => {
    const sideTray = { x: 1880, y: 12, width: 24, height: 24 };
    expect(
      placeFlyout({ trayBounds: sideTray, display: rightTaskbarDisplay, width, height }),
    ).toEqual({
      x: 1872 - width - 8,
      y: 8,
    });
  });

  it("keeps negative multi-monitor coordinates on that display", () => {
    const leftDisplay = {
      bounds: { x: -1920, y: 0, width: 1920, height: 1080 },
      workArea: { x: -1920, y: 0, width: 1920, height: 1040 },
    };
    const leftTray = { x: -140, y: 1048, width: 24, height: 24 };
    const placed = placeFlyout({ trayBounds: leftTray, display: leftDisplay, width, height });
    expect(placed.x).toBeGreaterThanOrEqual(-1920 + 8);
    expect(placed.x).toBeLessThanOrEqual(-1920 + 1920 - width - 8);
    expect(placed.y).toBe(1040 - height - 8);
  });

  it("clamps to the work area when the tray is near a corner", () => {
    const cornerTray = { x: 4, y: 1048, width: 24, height: 24 };
    const placed = placeFlyout({
      trayBounds: cornerTray,
      display: bottomTaskbarDisplay,
      width,
      height,
    });
    expect(placed.x).toBe(8);
    expect(placed.y).toBe(1040 - height - 8);
  });

  it("pins to the work area when the work area is smaller than the window", () => {
    const tinyDisplay = {
      bounds: { x: 0, y: 0, width: 360, height: 500 },
      workArea: { x: 0, y: 0, width: 360, height: 500 },
    };
    expect(
      placeFlyout({
        trayBounds: { x: 320, y: 470, width: 24, height: 24 },
        display: tinyDisplay,
        width,
        height,
      }),
    ).toEqual({ x: 0, y: 0 });
  });

  it("falls back to the bottom-right corner when the tray bounds are empty", () => {
    expect(
      placeFlyout({
        trayBounds: { x: 0, y: 0, width: 0, height: 0 },
        display: bottomTaskbarDisplay,
        width,
        height,
      }),
    ).toEqual({
      x: 1920 - width - 8,
      y: 1040 - height - 8,
    });
  });
});
