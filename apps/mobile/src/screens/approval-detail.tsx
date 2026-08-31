import * as LocalAuthentication from "expo-local-authentication";
import * as Haptics from "expo-haptics";
import { useLocalSearchParams, router } from "expo-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Platform, Pressable, ScrollView, Text, View } from "react-native";
import { api } from "@/utils/api";
import { colors } from "@/theme/colors";

export function ApprovalDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["approval", id],
    queryFn: () => api.get(id!),
    enabled: Boolean(id),
  });

  const decide = useMutation({
    mutationFn: async (decision: "approved" | "rejected") => {
      const biometric = await LocalAuthentication.authenticateAsync({
        promptMessage: "Confirm this decision",
        disableDeviceFallback: false,
      });
      if (!biometric.success) {
        throw new Error("Biometric confirmation was cancelled");
      }
      const { nonce } = await api.challenge(id!);
      return api.decide(id!, decision, nonce);
    },
    onSuccess: async () => {
      if (Platform.OS === "ios") {
        await Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success,
        );
      }
      await queryClient.invalidateQueries({ queryKey: ["inbox"] });
      await queryClient.invalidateQueries({ queryKey: ["approval", id] });
      router.back();
    },
  });

  const approval = query.data;

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.systemBackground }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ padding: 20, gap: 16 }}
    >
      {approval ? (
        <>
          <Text selectable style={{ color: colors.label, fontSize: 22, fontWeight: "600" }}>
            {approval.kind}
          </Text>
          <Text selectable style={{ color: colors.label }}>
            {approval.message}
          </Text>
          <Text selectable style={{ color: colors.secondaryLabel }}>
            Requested by {approval.requester_id}
          </Text>
          {Object.entries(approval.identifiers).map(([key, value]) => (
            <View key={key} style={{ gap: 4 }}>
              <Text style={{ color: colors.secondaryLabel }}>{key}</Text>
              <Text selectable style={{ color: colors.label }}>
                {value}
              </Text>
            </View>
          ))}
          {approval.status === "pending" ? (
            <View style={{ gap: 12 }}>
              <Pressable
                onPress={() => decide.mutate("approved")}
                disabled={decide.isPending}
                style={{
                  backgroundColor: colors.systemGreen,
                  padding: 14,
                  borderRadius: 12,
                  alignItems: "center",
                }}
              >
                <Text style={{ color: "#fff", fontWeight: "600" }}>Approve</Text>
              </Pressable>
              <Pressable
                onPress={() => decide.mutate("rejected")}
                disabled={decide.isPending}
                style={{
                  backgroundColor: colors.systemRed,
                  padding: 14,
                  borderRadius: 12,
                  alignItems: "center",
                }}
              >
                <Text style={{ color: "#fff", fontWeight: "600" }}>Reject</Text>
              </Pressable>
            </View>
          ) : (
            <Text style={{ color: colors.secondaryLabel }}>{approval.status}</Text>
          )}
          {decide.error ? (
            <Text style={{ color: colors.systemRed }}>{decide.error.message}</Text>
          ) : null}
        </>
      ) : (
        <Text style={{ color: colors.secondaryLabel }}>
          {query.isLoading ? "Loading…" : "Not found"}
        </Text>
      )}
    </ScrollView>
  );
}
