import * as Haptics from "expo-haptics";
import { router, useLocalSearchParams } from "expo-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ConfirmPin } from "@/components/confirm-pin";
import { HoldButton } from "@/components/hold-button";
import { BackButton, Card, SectionLabel, SolidButton, TierChip } from "@/components/ui";
import { useNow } from "@/hooks/use-now";
import { mono, sans, tierBg } from "@/theme";
import { api, type Approval } from "@/utils/api";
import {
  humanKind,
  initials,
  parameterRows,
  receiptStamp,
} from "@/utils/approval-copy";
import { authenticate, hasBiometrics } from "@/utils/biometrics";
import { pin } from "@/utils/pin";
import { usePrefs, useTokens } from "@/utils/prefs";

type Decision = "approved" | "rejected";
type Phase = "idle" | "holding" | "verifying";

/**
 * Decide flow, as drawn: hold Approve/Reject → OS biometric prompt → server
 * challenge + decide → "Approved / Rejected" receipt. If biometrics are not
 * enrolled or the prompt is cancelled, the local passcode sheet takes over.
 */
export function ApprovalDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const queryClient = useQueryClient();
  const t = useTokens();
  const { t: s, lang } = usePrefs();
  const insets = useSafeAreaInsets();
  const now = useNow(1000);

  const [intent, setIntent] = useState<Decision | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [askPin, setAskPin] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{ decision: Decision; at: string } | null>(null);
  const busy = useRef(false);

  const query = useQuery({
    queryKey: ["approval", id],
    queryFn: () => api.get(id!),
    enabled: Boolean(id),
    refetchInterval: receipt ? false : 4000,
  });

  const decide = useMutation({
    mutationFn: async (decision: Decision) => {
      const { nonce } = await api.challenge(id!);
      return api.decide(id!, decision, nonce);
    },
    onSuccess: async (updated, decision) => {
      if (process.env.EXPO_OS === "ios") {
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
      queryClient.setQueryData(
        ["inbox"],
        (current: { approvals?: Approval[] } | undefined) => ({
          approvals: (current?.approvals ?? []).filter((row) => row.id !== id),
        }),
      );
      queryClient.setQueryData(["approval", id], updated);
      void queryClient.invalidateQueries({ queryKey: ["inbox"] });
      void queryClient.invalidateQueries({ queryKey: ["activity"] });
      setReceipt({ decision, at: new Date().toISOString() });
    },
    onSettled: () => {
      busy.current = false;
      setPhase("idle");
      setIntent(null);
    },
  });

  const approval = query.data;

  useEffect(() => {
    // Someone else finished it (or it timed out) while we were looking.
    if (approval && approval.status !== "pending" && !receipt && !decide.isPending) {
      setPhase("idle");
      setIntent(null);
    }
  }, [approval, receipt, decide.isPending]);

  async function verify(decision: Decision) {
    if (busy.current) return;
    busy.current = true;
    setPhase("verifying");
    if (await hasBiometrics()) {
      const ok = await authenticate(s.signPrompt);
      if (ok) {
        decide.mutate(decision);
        return;
      }
    }
    // No biometrics, or the OS prompt was cancelled: fall back to the passcode.
    busy.current = false;
    setPinError(null);
    setAskPin(true);
  }

  async function confirmWithPin(code: string) {
    if (!intent) return;
    if (!(await pin.verify(code))) {
      if (process.env.EXPO_OS === "ios") {
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      }
      setPinError(s.wrongPasscode);
      return;
    }
    setAskPin(false);
    busy.current = true;
    decide.mutate(intent);
  }

  function cancelPin() {
    setAskPin(false);
    setPinError(null);
    setPhase("idle");
    setIntent(null);
  }

  function goBack() {
    if (router.canGoBack()) router.back();
    else router.replace("/");
  }

  const rows = approval ? parameterRows(approval, s, now) : [];

  return (
    <View style={{ flex: 1, backgroundColor: t.paper }}>
      <View
        style={{
          paddingTop: insets.top + 4,
          paddingHorizontal: 16,
          paddingBottom: 12,
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          borderBottomWidth: 1,
          borderBottomColor: t.line,
          backgroundColor: t.paper,
        }}
      >
        <BackButton onPress={goBack} />
        <Text style={[sans(600, 13.5, 1), { color: t.ink(0.6) }]}>{s.authorizationRequest}</Text>
        {approval ? (
          <View style={{ marginLeft: "auto" }}>
            <TierChip tier={approval.tier} filled />
          </View>
        ) : null}
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingTop: 16, paddingHorizontal: 18, paddingBottom: 26 }}
      >
        {approval ? (
          <>
            <Text style={[sans(600, 27, 1.15, -0.03), { color: t.inkHex }]}>
              {approval.message}
            </Text>

            <SectionLabel style={{ marginTop: 22 }}>{s.requestedBy}</SectionLabel>
            <Card
              style={{
                marginTop: 8,
                flexDirection: "row",
                alignItems: "center",
                gap: 11,
                paddingVertical: 13,
                paddingHorizontal: 14,
              }}
            >
              <View
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 10,
                  borderCurve: "continuous",
                  backgroundColor: t.ink(0.06),
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text style={[mono(500, 12, 1), { color: t.inkHex }]}>
                  {initials(approval.requester_name)}
                </Text>
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={[sans(600, 14, 1.25), { color: t.inkHex }]}>
                  {approval.requester_name}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[sans(400, 12.5, 1.3), { color: t.ink(0.5), marginTop: 3 }]}
                >
                  {humanKind(approval.kind)} · {approval.requester_id}
                </Text>
              </View>
              <View
                style={{
                  paddingVertical: 5,
                  paddingHorizontal: 8,
                  borderRadius: 8,
                  borderCurve: "continuous",
                  backgroundColor: tierBg(t, "routine"),
                }}
              >
                <Text style={[sans(500, 11, 1), { color: t.ok }]}>{s.identityVerified}</Text>
              </View>
            </Card>

            <SectionLabel style={{ marginTop: 22 }}>{s.exactParameters}</SectionLabel>
            <Card style={{ marginTop: 8, paddingTop: 4, paddingHorizontal: 14, paddingBottom: 6 }}>
              {rows.map((row, index) => (
                <View
                  key={`${row.label}-${index}`}
                  style={{
                    flexDirection: "row",
                    alignItems: "flex-start",
                    justifyContent: "space-between",
                    gap: 18,
                    paddingVertical: 11,
                    borderBottomWidth: index === rows.length - 1 ? 0 : 1,
                    borderBottomColor: t.lineSoft,
                  }}
                >
                  <Text style={[sans(400, 13, 1.4), { color: t.ink(0.48), flexShrink: 0 }]}>
                    {row.label}
                  </Text>
                  <Text
                    selectable
                    style={[
                      row.mono ? mono(500, 12.5, 1.45) : sans(600, 13.5, 1.4),
                      { color: t.inkHex, flex: 1, minWidth: 0, textAlign: "right" },
                    ]}
                  >
                    {row.value}
                  </Text>
                </View>
              ))}
            </Card>

            {decide.error ? (
              <Text
                selectable
                style={[sans(400, 13, 1.4), { color: t.bad, marginTop: 16 }]}
              >
                {decide.error.message}
              </Text>
            ) : null}
            {approval.status !== "pending" && !receipt ? (
              <Text style={[sans(400, 13, 1.4), { color: t.ink(0.5), marginTop: 16 }]}>
                {s.noLongerPending}
              </Text>
            ) : null}
          </>
        ) : (
          <Text style={[sans(400, 13.5, 1.45), { color: t.ink(0.5) }]}>
            {query.isLoading ? s.loading : query.error?.message ?? s.notFound}
          </Text>
        )}
      </ScrollView>

      {approval?.status === "pending" ? (
        <View
          style={{
            paddingTop: 12,
            paddingHorizontal: 18,
            paddingBottom: Math.max(insets.bottom, 12) + 14,
            borderTopWidth: 1,
            borderTopColor: t.line,
            backgroundColor: t.paperAlpha(0.96),
          }}
        >
          <View style={{ flexDirection: "row", gap: 10 }}>
            <HoldButton
              color={t.bad}
              label={s.reject}
              holdingLabel={s.rejecting}
              verifyingLabel={s.verifying}
              phase={intent === "rejected" ? phase : "idle"}
              disabled={decide.isPending || (intent !== null && intent !== "rejected")}
              onHoldStart={() => {
                setIntent("rejected");
                setPhase("holding");
              }}
              onHoldCancel={() => {
                setPhase("idle");
                setIntent(null);
              }}
              onComplete={() => void verify("rejected")}
            />
            <HoldButton
              color={t.ok}
              label={s.approve}
              holdingLabel={s.approving}
              verifyingLabel={s.verifying}
              phase={intent === "approved" ? phase : "idle"}
              disabled={decide.isPending || (intent !== null && intent !== "approved")}
              onHoldStart={() => {
                setIntent("approved");
                setPhase("holding");
              }}
              onHoldCancel={() => {
                setPhase("idle");
                setIntent(null);
              }}
              onComplete={() => void verify("approved")}
            />
          </View>
        </View>
      ) : null}

      {askPin && intent ? (
        <ConfirmPin
          title={intent === "approved" ? s.confirmApprove : s.confirmReject}
          detail={s.passcodeThenSign}
          error={pinError}
          onCancel={cancelPin}
          onComplete={(code) => void confirmWithPin(code)}
        />
      ) : null}

      {receipt && approval ? (
        <Receipt
          decision={receipt.decision}
          action={approval.message}
          stamp={receiptStamp(receipt.at, lang)}
          onDone={goBack}
        />
      ) : null}
    </View>
  );
}

function Receipt({
  decision,
  action,
  stamp,
  onDone,
}: {
  decision: Decision;
  action: string;
  stamp: string;
  onDone: () => void;
}) {
  const t = useTokens();
  const { t: s } = usePrefs();
  const insets = useSafeAreaInsets();
  const approved = decision === "approved";
  return (
    <View
      style={{
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        backgroundColor: t.paper,
        paddingHorizontal: 20,
        paddingTop: insets.top,
        paddingBottom: Math.max(insets.bottom, 14) + 16,
      }}
    >
      <View
        style={{
          flex: 1,
          alignItems: "center",
          justifyContent: "center",
          gap: 18,
          paddingHorizontal: 8,
        }}
      >
        <View
          style={{
            width: 74,
            height: 74,
            borderRadius: 26,
            borderCurve: "continuous",
            backgroundColor: approved ? t.okBg2 : t.badBg,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text style={[sans(400, 30, 1), { color: approved ? t.ok : t.bad }]}>
            {approved ? "✓" : "✕"}
          </Text>
        </View>
        <View style={{ alignItems: "center" }}>
          <Text style={[sans(600, 26, 1.15, -0.03), { color: t.inkHex }]}>
            {approved ? s.approved : s.rejected}
          </Text>
          <Text
            style={[
              sans(400, 14.5, 1.45),
              { color: t.ink(0.55), marginTop: 10, textAlign: "center" },
            ]}
          >
            {action}
          </Text>
          <Text style={[mono(500, 12, 1), { color: t.ink(0.38), marginTop: 8 }]}>{stamp}</Text>
        </View>
      </View>
      <SolidButton title={s.backToRequests} onPress={onDone} style={{ marginTop: 16 }} />
    </View>
  );
}
