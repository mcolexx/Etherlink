/// <reference types="vite/client" />
import type { DesktopApi } from "../shared/api.js";

declare global {
  interface Window {
    etherlink: DesktopApi;
  }
}
