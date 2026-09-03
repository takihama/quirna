import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { Pressable, ScrollView } from "react-native";
import { AppText } from "@/components/app-text";
import { useColorScheme } from "@/hooks/use-color-scheme";
import { radius, spacing } from "@/theme";
import { brandColors } from "@/theme/colors";
import { api } from "@/utils/api";
import { useAuth } from "@/utils/auth-context";

export function AccountScreen() {
  const session = useAuth();
  const brand = brandColors(useColorScheme());
  const me = useQuery({ queryKey: ["me"], queryFn: api.me });

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: brand.canvas }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ padding: spacing.md, gap: spacing.md }}
    >
      <AppText selectable variant="headline">
        {me.data?.user.email ?? "Signed in"}
      </AppText>
      {me.data?.org ? (
        <AppText selectable variant="subhead">
          {me.data.org.name}
          {"\n"}
          {me.data.org.id}
        </AppText>
      ) : null}
      <Pressable
        onPress={async () => {
          await session.signOut();
          router.replace("/login");
        }}
        style={{
          backgroundColor: brand.card,
          padding: 14,
          borderRadius: radius.md,
          borderCurve: "continuous",
          alignItems: "center",
        }}
      >
        <AppText variant="headline">Sign out</AppText>
      </Pressable>
    </ScrollView>
  );
}
