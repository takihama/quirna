import { db } from "./db";

export type DeviceState = { push_enabled: boolean; push_registered: boolean };

/**
 * The only client that claims a platform is the phone. A console login also
 * creates a device row and never calls this route, so anything else is ignored
 * and stays "" — see `deviceFor` in routes/dashboard.ts, which reads this to
 * tell an approval device from a browser.
 */
export const MOBILE_PLATFORM = "mobile";

export type DevicePatch = {
  /** Expo push token; null forgets it. Absent leaves it alone. */
  push_token?: string | null;
  /** Mutes pushes without forgetting the token, so Settings can flip back on. */
  push_enabled?: boolean;
  /** Human label ("iPhone 16 Pro") shown in the console. */
  name?: string;
  /** "mobile" marks this row as an approval device. Anything else is ignored. */
  platform?: string;
};

/** What the phone needs to render its push toggle. Unknown devices read as enabled. */
export function deviceState(deviceId: string): DeviceState {
  const device = db
    .query(`SELECT push_token, push_enabled FROM devices WHERE id = ?`)
    .get(deviceId) as { push_token: string | null; push_enabled: number } | undefined;
  return {
    push_enabled: device ? device.push_enabled === 1 : true,
    push_registered: Boolean(device?.push_token),
  };
}

export function updateDevice(deviceId: string, patch: DevicePatch): DeviceState {
  if (typeof patch.name === "string") {
    db.query(`UPDATE devices SET name = ? WHERE id = ?`).run(
      patch.name.trim().slice(0, 80),
      deviceId,
    );
  }
  if (patch.platform === MOBILE_PLATFORM) {
    db.query(`UPDATE devices SET platform = ? WHERE id = ?`).run(MOBILE_PLATFORM, deviceId);
  }
  if ("push_token" in patch) {
    db.query(`UPDATE devices SET push_token = ? WHERE id = ?`).run(
      patch.push_token ?? null,
      deviceId,
    );
  }
  if (typeof patch.push_enabled === "boolean") {
    db.query(`UPDATE devices SET push_enabled = ? WHERE id = ?`).run(
      patch.push_enabled ? 1 : 0,
      deviceId,
    );
  }
  return deviceState(deviceId);
}
