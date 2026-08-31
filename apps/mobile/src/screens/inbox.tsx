import { useQuery } from "@tanstack/react-query";
import { Link } from "expo-router";
import { FlatList, Pressable, Text } from "react-native";
import { api, type Approval } from "@/utils/api";
import { colors } from "@/theme/colors";

export function InboxScreen() {
  const query = useQuery({
    queryKey: ["inbox"],
    queryFn: api.inbox,
    refetchInterval: 4000,
  });

  return (
    <FlatList
      style={{ flex: 1, backgroundColor: colors.systemBackground }}
      contentInsetAdjustmentBehavior="automatic"
      data={query.data?.approvals ?? []}
      keyExtractor={(item) => item.id}
      refreshing={query.isFetching}
      onRefresh={() => void query.refetch()}
      ListEmptyComponent={
        <Text style={{ padding: 24, color: colors.secondaryLabel }}>
          {query.isLoading ? "Loading…" : "No pending approvals"}
        </Text>
      }
      renderItem={({ item }) => <InboxRow approval={item} />}
    />
  );
}

function InboxRow({ approval }: { approval: Approval }) {
  return (
    <Link href={`/approval/${approval.id}`} asChild>
      <Pressable
        style={{
          padding: 16,
          gap: 6,
          borderBottomWidth: 1,
          borderBottomColor: colors.separator,
        }}
      >
        <Text style={{ color: colors.label, fontWeight: "600" }}>
          {approval.kind}
        </Text>
        <Text style={{ color: colors.secondaryLabel }}>{approval.message}</Text>
      </Pressable>
    </Link>
  );
}
