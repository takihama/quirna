import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { api } from "./api";
import { type Tier } from "../theme/tokens";

/**
 * Pushes are alerts only: the notification carries the approval id and two
 * actions (Review / Later). Nothing is ever decided from the notification.
 */
export const APPROVAL_CATEGORY = "approval";

const TIERS: readonly Tier[] = ["routine", "elevated", "critical"];

/**
 * Android channel id for a tier. Must match `androidChannelForTier` in
 * `@checkpoint/shared` — apps/api/src/callbacks.ts sets this as the push
 * payload's `channelId`, and Android silently falls back to a default
 * channel if no channel with that exact id was ever created here. The two
 * copies aren't imported from one place because the mobile app doesn't
 * depend on `@checkpoint/shared` (it keeps its own `Tier` type in
 * `theme/tokens.ts`); the format string is trivial enough that duplicating
 * it is cheaper than adding that dependency.
 */
function androidChannelForTier(tier: Tier): string {
  return `approvals-${tier}`;
}

/**
 * One Android channel per tier, so a critical request rings/vibrates more
 * insistently than a routine one — the closest an OS notification gets to
 * the canvas's tier colors, which Android and Expo's push API otherwise
 * have no per-message way to render. Light color is the same hex as
 * `tierInk` in `theme/tokens.ts` (light scheme) — keep both in sync if the
 * design system's tier colors ever change.
 */
const ANDROID_CHANNEL_CONFIG: Record<
  Tier,
  { importance: Notifications.AndroidImportance; vibrationPattern: number[]; lightColor: string }
> = {
  critical: {
    importance: Notifications.AndroidImportance.MAX,
    vibrationPattern: [0, 300, 150, 300, 150, 300],
    lightColor: "#B4331F", // tokens.ts crit (light)
  },
  elevated: {
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 250, 250, 250],
    lightColor: "#9A6816", // tokens.ts warn (light)
  },
  routine: {
    importance: Notifications.AndroidImportance.DEFAULT,
    vibrationPattern: [0, 150],
    lightColor: "#2F6350", // tokens.ts ok2 (light)
  },
};

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

let configured = false;

export async function configureNotifications(): Promise<void> {
  if (configured) return;
  configured = true;
  try {
    if (Platform.OS === "android") {
      await Promise.all(
        TIERS.map((tier) => {
          const cfg = ANDROID_CHANNEL_CONFIG[tier];
          return Notifications.setNotificationChannelAsync(androidChannelForTier(tier), {
            name: `Approval requests (${tier})`,
            importance: cfg.importance,
            sound: "default",
            vibrationPattern: cfg.vibrationPattern,
            lightColor: cfg.lightColor,
            lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
          });
        }),
      );
    }
    await Notifications.setNotificationCategoryAsync(APPROVAL_CATEGORY, [
      {
        identifier: "review",
        buttonTitle: "Review",
        options: { opensAppToForeground: true },
      },
      {
        identifier: "later",
        buttonTitle: "Later",
        options: { opensAppToForeground: false },
      },
    ]);
  } catch {
    // Expo Go without push support: the app still works with polling.
  }
}

export function approvalIdFrom(
  response: Notifications.NotificationResponse | null | undefined,
): string | null {
  if (!response) return null;
  if (response.actionIdentifier === "later") return null;
  const data = response.notification.request.content.data as
    | { approvalId?: unknown }
    | undefined;
  return typeof data?.approvalId === "string" ? data.approvalId : null;
}

export type PushPermission = "granted" | "denied" | "undetermined" | "unsupported";

export async function pushPermission(): Promise<PushPermission> {
  if (!Device.isDevice) return "unsupported";
  const current = await Notifications.getPermissionsAsync();
  return current.status;
}

/**
 * Ask the OS (once) and store the Expo token on this device row.
 * Returns whether a token ended up registered.
 */
export async function registerForPush(): Promise<boolean> {
  if (!Device.isDevice) return false;
  await configureNotifications();
  const existing = await Notifications.getPermissionsAsync();
  let status = existing.status;
  if (status !== "granted") {
    const asked = await Notifications.requestPermissionsAsync();
    status = asked.status;
  }
  if (status !== "granted") return false;
  const projectId =
    Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  const token = await Notifications.getExpoPushTokenAsync(
    projectId ? { projectId } : undefined,
  );
  await api.registerDevice({ push_token: token.data, push_enabled: true });
  return true;
}

/** Settings toggle: mute without forgetting the token, or re-enable. */
export async function setPushEnabled(enabled: boolean): Promise<boolean> {
  if (!enabled) {
    await api.registerDevice({ push_enabled: false });
    return false;
  }
  const registered = await registerForPush();
  if (!registered) {
    await api.registerDevice({ push_enabled: true });
  }
  return registered;
}
