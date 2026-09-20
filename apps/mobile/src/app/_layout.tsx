import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Notifications from "expo-notifications";
import { router, Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import { LockScreen } from "@/screens/lock";
import { useDesignFonts } from "@/theme";
import { AuthProvider, useAuth } from "@/utils/auth-context";
import { PrefsProvider, usePrefs } from "@/utils/prefs";
import { approvalIdFrom, configureNotifications, enrollDevice } from "@/utils/push";

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 5_000, retry: 1 },
  },
});

export default function RootLayout() {
  return (
    <QueryClientProvider client={queryClient}>
      <PrefsProvider>
        <AuthProvider>
          <RootStack />
        </AuthProvider>
      </PrefsProvider>
    </QueryClientProvider>
  );
}

/** Tapping "Review" (or the notification body) opens the request. "Later" does nothing. */
function useNotificationTaps(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    void configureNotifications();
    let cancelled = false;
    void Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        const id = approvalIdFrom(response);
        if (id && !cancelled) router.push(`/approval/${id}`);
      })
      .catch(() => undefined);
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const id = approvalIdFrom(response);
      if (id) router.push(`/approval/${id}`);
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [enabled]);
}

/**
 * Claim this device row as the phone once per launch, so an install that
 * predates `platform` — or one whose push registration failed at login — stops
 * reading as "No device enrolled" in the Console. Never prompts: it only sends
 * up a token the OS has already granted.
 */
function useDeviceEnrollment(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    void enrollDevice().catch(() => undefined);
  }, [enabled]);
}

function RootStack() {
  const { ready, signedIn, pinSet, unlocked } = useAuth();
  const prefs = usePrefs();
  const fontsReady = useDesignFonts();
  const t = prefs.tokens;
  const booted = ready && prefs.ready && fontsReady;

  useEffect(() => {
    if (booted) void SplashScreen.hideAsync().catch(() => undefined);
  }, [booted]);

  useNotificationTaps(booted && signedIn);
  useDeviceEnrollment(booted && signedIn);

  if (!booted) return null;

  return (
    <View style={{ flex: 1, backgroundColor: t.paper }}>
      <StatusBar style={prefs.scheme === "dark" ? "light" : "dark"} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: t.paper },
          animation: "fade",
        }}
      >
        <Stack.Screen name="index" />
        <Stack.Screen name="login" />
        <Stack.Screen name="setup-pin" />
        <Stack.Screen name="change-pin" options={{ animation: "slide_from_bottom" }} />
        <Stack.Screen name="(app)" />
        <Stack.Screen name="approval/[id]" options={{ animation: "slide_from_right" }} />
      </Stack>
      {signedIn && pinSet && !unlocked ? (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: t.paper }]}>
          <LockScreen />
        </View>
      ) : null}
    </View>
  );
}
