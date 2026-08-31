import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text } from "react-native";
import { auth } from "@/utils/auth";
import { useAuth } from "@/utils/auth-context";
import { colors } from "@/theme/colors";

export function AccountScreen() {
  const [email, setEmail] = useState<string | null>(null);
  const session = useAuth();

  useEffect(() => {
    void auth.getEmail().then(setEmail);
  }, []);

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.systemBackground }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ padding: 20, gap: 16 }}
    >
      <Text style={{ color: colors.label }}>{email ?? "Signed in"}</Text>
      <Pressable
        onPress={async () => {
          await session.signOut();
          router.replace("/login");
        }}
        style={{
          backgroundColor: colors.secondaryBackground,
          padding: 14,
          borderRadius: 12,
          alignItems: "center",
        }}
      >
        <Text style={{ color: colors.label, fontWeight: "600" }}>Sign out</Text>
      </Pressable>
    </ScrollView>
  );
}
