import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Card, ScreenTitle, SectionLabel } from "@/components/ui";
import { mono, sans } from "@/theme";
import { type ActivityItem, api } from "@/utils/api";
import { activityMeta, groupByDay, timeOfDay } from "@/utils/approval-copy";
import { usePrefs, useTokens } from "@/utils/prefs";

type Filter = "all" | "approved" | "rejected" | "timed_out" | "pending";

export function ActivityScreen() {
  const t = useTokens();
  const { t: s, lang } = usePrefs();
  const insets = useSafeAreaInsets();
  const [filter, setFilter] = useState<Filter>("all");
  const query = useQuery({
    queryKey: ["activity"],
    queryFn: api.activity,
    refetchInterval: 8000,
  });

  const filters: { key: Filter; label: string }[] = [
    { key: "all", label: s.all },
    { key: "approved", label: s.approved },
    { key: "rejected", label: s.rejected },
    { key: "timed_out", label: s.expiredFilter },
    { key: "pending", label: s.awaitingFilter },
  ];

  const items = (query.data?.items ?? []).filter((item) =>
    filter === "all" ? true : item.status === filter,
  );
  const groups = groupByDay(items, s, lang);

  return (
    <View style={{ flex: 1, backgroundColor: t.paper }}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingTop: insets.top + 8,
          paddingHorizontal: 18,
          paddingBottom: insets.bottom + 22,
        }}
      >
        <ScreenTitle title={s.activity} onBack={() => router.back()} />

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 7 }}
          style={{ marginBottom: 16, flexGrow: 0 }}
        >
          {filters.map((f) => {
            const selected = f.key === filter;
            return (
              <Pressable
                key={f.key}
                onPress={() => setFilter(f.key)}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                style={{
                  paddingVertical: 7,
                  paddingHorizontal: 13,
                  borderRadius: 10,
                  borderCurve: "continuous",
                  borderWidth: 1,
                  borderColor: selected ? t.solid : t.ink(0.14),
                  backgroundColor: selected ? t.solid : "transparent",
                }}
              >
                <Text style={[sans(500, 12.5, 1), { color: selected ? t.onSolid : t.ink(0.6) }]}>
                  {f.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {query.isLoading ? (
          <Text style={[sans(400, 13.5, 1.45), { color: t.ink(0.5) }]}>{s.loading}</Text>
        ) : query.error ? (
          <Text selectable style={[sans(400, 13.5, 1.45), { color: t.bad }]}>
            {query.error.message}
          </Text>
        ) : groups.length === 0 ? (
          <Text style={[sans(400, 13.5, 1.45), { color: t.ink(0.5), marginTop: 14 }]}>
            {s.nothingYet}
          </Text>
        ) : (
          groups.map((group) => (
            <View key={group.label}>
              <SectionLabel style={{ marginTop: 14, marginBottom: 8, color: t.ink(0.38) }}>
                {group.label}
              </SectionLabel>
              {group.items.map((item) => (
                <ActivityRow key={item.id} item={item} />
              ))}
            </View>
          ))
        )}
      </ScrollView>
    </View>
  );
}

function ActivityRow({ item }: { item: ActivityItem }) {
  const t = useTokens();
  const { t: s, lang } = usePrefs();
  const ink = item.status === "approved" ? t.ok2 : item.status === "rejected" ? t.bad : t.ink(0.42);
  const glyph =
    item.status === "approved"
      ? "✓"
      : item.status === "rejected"
        ? "✕"
        : item.status === "pending"
          ? "…"
          : "—";
  return (
    <Card
      radius={18}
      style={{
        flexDirection: "row",
        gap: 12,
        alignItems: "center",
        padding: 14,
        marginBottom: 8,
      }}
    >
      <View
        style={{
          width: 26,
          height: 26,
          borderRadius: 13,
          borderWidth: 1.5,
          borderColor: ink,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text style={[sans(600, 11, 1), { color: ink }]}>{glyph}</Text>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[sans(600, 14.5, 1.3), { color: t.ink(0.82) }]}>{item.message}</Text>
        <Text style={[sans(400, 12.5, 1.4), { color: t.ink(0.45), marginTop: 4 }]}>
          {activityMeta(item, s)}
        </Text>
      </View>
      <Text style={[mono(500, 11.5, 1), { color: t.ink(0.35), alignSelf: "flex-start" }]}>
        {timeOfDay(item.decided_at, lang)}
      </Text>
    </Card>
  );
}
