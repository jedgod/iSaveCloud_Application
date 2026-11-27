import * as Battery from 'expo-battery';

/**
 * The phone's battery as a whole-number percentage (0-100) for location reports, or undefined when the phone cannot say (unsupported, permission, error).
 * Never a guess or a default: the server stores "no battery" in that case and the web shows "Not reported".
 */
export async function currentBatteryPercent(): Promise<number | undefined> {
  try {
    const level = await Battery.getBatteryLevelAsync(); // 0..1, or -1 when unknown
    return Number.isFinite(level) && level >= 0 && level <= 1 ? Math.round(level * 100) : undefined;
  } catch {
    return undefined;
  }
}
