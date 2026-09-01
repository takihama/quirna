import { Tabs } from "expo-router";
import { useColorScheme } from "@/hooks/use-color-scheme";
import { brandColors } from "@/theme/colors";

export default function AppTabs() {
  const brand = brandColors(useColorScheme());

  return (
    <Tabs
      screenOptions={{
        headerShadowVisible: false,
        headerStyle: { backgroundColor: brand.canvas },
        headerTitleStyle: { color: brand.ink },
        tabBarActiveTintColor: brand.accent,
        tabBarInactiveTintColor: brand.mute,
        tabBarStyle: { backgroundColor: brand.card },
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Inbox" }} />
      <Tabs.Screen name="account" options={{ title: "Account" }} />
    </Tabs>
  );
}
