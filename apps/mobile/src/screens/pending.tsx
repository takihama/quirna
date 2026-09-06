import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { FlatList, RefreshControl, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { RequestCard } from "@/components/request-card";
import { IconButton, MenuGlyph, ProfileGlyph, ScreenTitle } from "@/components/ui";
import { useNow } from "@/hooks/use-now";
import { sans } from "@/theme";
import { api } from "@/utils/api";
import { msLeft } from "@/utils/approval-copy";
import { usePrefs, useTokens } from "@/utils/prefs";

export function PendingScreen() {
  const t = useTokens();
  const { t: s } = usePrefs();
  const insets = useSafeAreaInsets();
  const now = useNow(1000);
  const [pulling, setPulling] = useState(false);
  const query = useQuery({
    queryKey: ["inbox"],
    queryFn: api.inbox,
    refetchInterval: 4000,
  });

  const items = [...(query.data?.approvals ?? [])].sort(
    (a, b) => msLeft(a, now) - msLeft(b, now),
  );

  return (
    <View style={{ flex: 1, backgroundColor: t.paper }}>
      <FlatList
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingTop: insets.top + 6,
          paddingHorizontal: 18,
          paddingBottom: insets.bottom + 22,
          flexGrow: 1,
        }}
        data={items}
        keyExtractor={(item) => item.id}
        refreshControl={
          <RefreshControl
            refreshing={pulling}
            tintColor={t.ink(0.5)}
            onRefresh={() => {
              setPulling(true);
              void query.refetch().finally(() => setPulling(false));
            }}
          />
        }
        ListHeaderComponent={
          <ScreenTitle
            title={s.pending}
            right={
              <>
                <IconButton label={s.activity} onPress={() => router.push("/activity")}>
                  <MenuGlyph />
                </IconButton>
                <IconButton label={s.settings} onPress={() => router.push("/settings")}>
                  <ProfileGlyph />
                </IconButton>
              </>
            }
          />
        }
        ListEmptyComponent={
          <View
            style={{
              flex: 1,
              minHeight: 520,
              alignItems: "center",
              justifyContent: "center",
              gap: 16,
            }}
          >
            {query.isLoading ? (
              <Text style={[sans(400, 13.5, 1.45), { color: t.ink(0.5) }]}>{s.loading}</Text>
            ) : query.error ? (
              <Text
                selectable
                style={[sans(400, 13.5, 1.45), { color: t.bad, textAlign: "center" }]}
              >
                {query.error.message}
              </Text>
            ) : (
              <>
                <View
                  style={{
                    width: 54,
                    height: 54,
                    borderRadius: 18,
                    borderCurve: "continuous",
                    borderWidth: 1.5,
                    borderColor: t.ink(0.14),
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={[sans(400, 22, 1), { color: t.ink(0.3) }]}>✓</Text>
                </View>
                <Text style={[sans(600, 17, 1.3), { color: t.inkHex }]}>
                  {s.nothingAwaiting}
                </Text>
              </>
            )}
          </View>
        }
        renderItem={({ item }) => (
          <RequestCard
            approval={item}
            now={now}
            onPress={() => router.push(`/approval/${item.id}`)}
          />
        )}
      />
    </View>
  );
}
