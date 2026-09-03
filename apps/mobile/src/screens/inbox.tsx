import { Link } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { FlatList, Pressable, View } from "react-native";
import { AppText } from "@/components/app-text";
import { useColorScheme } from "@/hooks/use-color-scheme";
import { radius, spacing } from "@/theme";
import { brandColors } from "@/theme/colors";
import { api, type Approval } from "@/utils/api";
import {
  approvalTitle,
  originatedAt,
  quorumLabel,
  relatedObject,
  timeLeft,
} from "@/utils/approval-copy";

export function InboxScreen() {
  const brand = brandColors(useColorScheme());
  const [pulling, setPulling] = useState(false);
  const query = useQuery({
    queryKey: ["inbox"],
    queryFn: api.inbox,
    refetchInterval: 4000,
  });

  const items = [...(query.data?.approvals ?? [])].sort(
    (a, b) => Date.parse(a.timeout_at) - Date.parse(b.timeout_at),
  );

  return (
    <FlatList
      style={{ flex: 1, backgroundColor: brand.canvas }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{
        padding: spacing.md,
        gap: spacing.sm,
        flexGrow: 1,
      }}
      data={items}
      keyExtractor={(item) => item.id}
      refreshing={pulling}
      onRefresh={() => {
        setPulling(true);
        void query.refetch().finally(() => setPulling(false));
      }}
      ListHeaderComponent={
        items.length > 0 ? (
          <AppText variant="caption">
            {items.length === 1
              ? "1 waiting"
              : `${items.length} waiting · oldest timeout first`}
          </AppText>
        ) : query.error ? (
          <AppText variant="subhead" style={{ color: brand.deny }}>
            {query.error.message}
          </AppText>
        ) : null
      }
      ListEmptyComponent={
        <View style={{ paddingTop: spacing.xl, gap: spacing.sm }}>
          <AppText variant="headline">
            {query.isLoading ? "Loading…" : "No pending approvals"}
          </AppText>
          <AppText variant="subhead">
            {query.error
              ? query.error.message
              : "Nothing waiting. New requests show up here until you decide or they time out."}
          </AppText>
        </View>
      }
      renderItem={({ item }) => <InboxRow approval={item} />}
    />
  );
}

function InboxRow({ approval }: { approval: Approval }) {
  const brand = brandColors(useColorScheme());
  const related = relatedObject(approval.identifiers);
  const remaining = timeLeft(approval.timeout_at);

  return (
    <Link href={`/approval/${approval.id}`} asChild>
      <Pressable
        style={{
          backgroundColor: brand.card,
          borderRadius: radius.lg,
          borderCurve: "continuous",
          padding: spacing.md,
          gap: spacing.xs,
          borderLeftWidth: 4,
          borderLeftColor: brand.accent,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
            gap: spacing.sm,
          }}
        >
          <AppText variant="headline" numberOfLines={1} style={{ flex: 1 }}>
            {approvalTitle(approval)}
          </AppText>
          <AppText variant="caption" style={{ color: brand.warn }}>
            {remaining}
          </AppText>
        </View>
        <AppText variant="subhead" numberOfLines={2}>
          {approval.message}
        </AppText>
        <AppText variant="caption">
          {originatedAt(approval.created_at)}
          {` · ${quorumLabel(approval)}`}
          {related ? ` · ${related}` : ""}
        </AppText>
      </Pressable>
    </Link>
  );
}
