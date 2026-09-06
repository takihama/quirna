import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { api } from "./api";

/**
 * Pushes are alerts only: the notification carries the approval id and two
 * actions (Review / Later). Nothing is ever decided from the notification.
 */
export const APPROVAL_CATEGORY = "approval";
export const APPROVALS_CHANNEL = "approvals";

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
      await Notifications.setNotificationChannelAsync(APPROVALS_CHANNEL, {
        name: "Approval requests",
        importance: Notifications.AndroidImportance.MAX,
        sound: "default",
        vibrationPattern: [0, 250, 250, 250],
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      });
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
