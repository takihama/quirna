import { Stack } from "expo-router";
import { useTokens } from "@/utils/prefs";

/** The design has no tab bar: Pending is home, Activity and Settings push on top. */
export default function AppStack() {
  const t = useTokens();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: t.paper },
        animation: "slide_from_right",
      }}
    >
      <Stack.Screen name="index" />
      <Stack.Screen name="activity" />
      <Stack.Screen name="settings" />
    </Stack>
  );
}
