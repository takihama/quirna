import type { ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Logo } from "@/components/logo";
import { sans } from "@/theme";
import { usePrefs, useTokens } from "@/utils/prefs";

/**
 * Enroll and passcode screens. Not on the design canvas, so they borrow the
 * Launch screen's composition: logo, wordmark, then the form on paper.
 */
export function GateScreen({
  children,
  subtitle,
}: {
  children: ReactNode;
  subtitle?: string;
}) {
  const t = useTokens();
  const { scheme, t: s } = usePrefs();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: t.paper }}>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      <ScrollView
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          flexGrow: 1,
          paddingTop: insets.top + 48,
          paddingBottom: insets.bottom + 40,
          paddingHorizontal: 24,
          gap: 28,
        }}
      >
        <View style={{ alignItems: "center", gap: 20 }}>
          <Logo size={80} />
          <View style={{ alignItems: "center" }}>
            <Text style={[sans(600, 30, 1.1, -0.03), { color: t.inkHex }]}>{s.appName}</Text>
            {subtitle ? (
              <Text
                style={[
                  sans(400, 13.5, 1.45),
                  { color: t.ink(0.5), marginTop: 8, textAlign: "center", maxWidth: 300 },
                ]}
              >
                {subtitle}
              </Text>
            ) : null}
          </View>
        </View>
        <View style={{ gap: 16 }}>{children}</View>
      </ScrollView>
    </View>
  );
}
