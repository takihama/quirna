import * as Haptics from "expo-haptics";
import * as LocalAuthentication from "expo-local-authentication";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pressable, ScrollView, View } from "react-native";
import { AppText } from "@/components/app-text";
import { DecideBar } from "@/components/decide-bar";
import { useColorScheme } from "@/hooks/use-color-scheme";
import { colors, radius, spacing } from "@/theme";
import { brandColors } from "@/theme/colors";
import { api } from "@/utils/api";
import {
  approvalTitle,
  originatedAt,
  quorumLabel,
  relatedObject,
  timeLeft,
} from "@/utils/approval-copy";

export function ApprovalDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const queryClient = useQueryClient();
  const brand = brandColors(useColorScheme());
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
      if (process.env.EXPO_OS === "ios") {
        await Haptics.notificationAsync(
          Haptics.NotificationFeedbackType.Success,
        );
      }
      await queryClient.setQueryData(
        ["inbox"],
        (current: { approvals?: { id: string }[] } | undefined) => ({
          approvals: (current?.approvals ?? []).filter((row) => row.id !== id),
        }),
      );
      await queryClient.invalidateQueries({ queryKey: ["inbox"] });
      await queryClient.invalidateQueries({ queryKey: ["approval", id] });
      router.back();
    },
  });

  const approval = query.data;
  const title = approval ? approvalTitle(approval) : "Request";
  const related = approval ? relatedObject(approval.identifiers) : null;
  const identifierRows = approval
    ? Object.entries(approval.identifiers)
    : [];

  return (
    <View style={{ flex: 1, backgroundColor: brand.canvas }}>
      <Stack.Screen options={{ title, headerBackTitle: "Inbox" }} />
      <ScrollView
        style={{ flex: 1 }}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          padding: spacing.md,
          gap: spacing.md,
          paddingBottom: spacing.lg,
        }}
      >
        {approval ? (
          <>
            <View style={{ gap: spacing.xs }}>
              <AppText variant="caption" style={{ color: brand.accent }}>
                {approval.status === "pending"
                  ? `${quorumLabel(approval)} · ${timeLeft(approval.timeout_at)}`
                  : `${approval.status.replace("_", " ")} · ${quorumLabel(approval)}`}
              </AppText>
              <AppText variant="subhead">
                Requested {originatedAt(approval.created_at)}
              </AppText>
              <AppText variant="subhead">
                Initiated by {approval.requester_id}
              </AppText>
            </View>

            {related ? (
              <View
                style={{
                  backgroundColor: brand.card,
                  borderRadius: radius.md,
                  borderCurve: "continuous",
                  padding: spacing.md,
                  borderWidth: 1,
                  borderColor: colors.separator,
                }}
              >
                <AppText variant="caption">Related</AppText>
                <AppText selectable variant="headline">
                  {related}
                </AppText>
              </View>
            ) : null}

            <View
              style={{
                backgroundColor: brand.tint,
                borderRadius: radius.lg,
                borderCurve: "continuous",
                padding: spacing.md,
                gap: spacing.sm,
              }}
            >
              <AppText variant="caption" style={{ color: brand.accent }}>
                {approval.kind.replace(/[_-]+/g, " ")}
              </AppText>
              <AppText selectable variant="body">
                {approval.message}
              </AppText>
            </View>

            {identifierRows.length > 0 ? (
              <View
                style={{
                  backgroundColor: brand.card,
                  borderRadius: radius.lg,
                  borderCurve: "continuous",
                  overflow: "hidden",
                }}
              >
                {identifierRows.map(([key, value], index) => (
                  <View
                    key={key}
                    style={{
                      padding: spacing.md,
                      gap: spacing.xs,
                      borderTopWidth: index === 0 ? 0 : 1,
                      borderTopColor: colors.separator,
                    }}
                  >
                    <AppText variant="caption">{key}</AppText>
                    <AppText selectable variant="headline">
                      {value}
                    </AppText>
                  </View>
                ))}
              </View>
            ) : null}

            {decide.error ? (
              <AppText selectable variant="subhead" style={{ color: brand.deny }}>
                {decide.error.message}
              </AppText>
            ) : null}
          </>
        ) : (
          <AppText variant="subhead">
            {query.isLoading ? "Loading…" : "Not found"}
          </AppText>
        )}
      </ScrollView>

      {approval?.status === "pending" ? (
        <DecideBar
          disabled={decide.isPending}
          onApprove={() => decide.mutate("approved")}
          onDeny={() => decide.mutate("rejected")}
        />
      ) : approval ? (
        <View
          style={{
            padding: spacing.md,
            borderTopWidth: 1,
            borderTopColor: colors.separator,
          }}
        >
          <Pressable onPress={() => router.back()}>
            <AppText variant="headline" style={{ textAlign: "center" }}>
              Back to inbox
            </AppText>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}
