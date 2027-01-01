/**
 * Live emulator integration (Ubuntu host).
 * Wired by bootstrap: adb + scrcpy + uiautomator dump.
 * This module documents hooks; production capture runs as child processes with timeouts.
 */

export interface EmulatorBridgeOptions {
  adbPath?: string;
  packageName: string;
  scrcpyArgs?: string[];
}

export interface CaptureResult {
  frameBase64?: string;
  uiXml?: string;
  error?: string;
}

/** Placeholder: invoked from host when KOSHER_MODE=live */
export async function captureFrame(_opts: EmulatorBridgeOptions): Promise<CaptureResult> {
  return {
    error: 'emulator_bridge_not_configured',
  };
}

export async function sendTap(_x: number, _y: number): Promise<void> {
  throw new Error('emulator_bridge_not_configured');
}

export async function sendText(_text: string): Promise<void> {
  throw new Error('emulator_bridge_not_configured');
}