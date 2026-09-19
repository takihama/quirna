import { Pressable, Text, View } from "react-native";
import { TierChip } from "@/components/ui";
import { clockInk, mono, sans } from "@/theme";
import type { Approval } from "@/utils/api";
import { byLine, formatCountdown, msLeft, windowFraction } from "@/utils/approval-copy";
import { usePrefs, useTokens } from "@/utils/prefs";

/**
 * One pending request, as laid out on the design's "Pending" screen — minus
 * the canvas's policy chip: the policy's name is the admin's configuration,
 * and tells the approver nothing about what they are signing (ADR-0029).
 */
export function RequestCard({
  approval,
  now,
  onPress,
}: {
  approval: Approval;
  now: number;
  onPress: () => void;
}) {
  const t = useTokens();
  const { t: s } = usePrefs();
  const left = msLeft(approval, now);
  const clock = clockInk(t, left);
  const hasExpiry = Number.isFinite(left);

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => ({
        backgroundColor: t.card,
        borderWidth: 1,
        borderColor: t.line,
        borderRadius: 20,
        borderCurve: "continuous",
        paddingTop: 15,
        paddingHorizontal: 16,
        paddingBottom: 13,
        marginBottom: 12,
        shadowColor: t.inkHex,
        shadowOpacity: 0.06,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 6 },
        elevation: 2,
        opacity: pressed ? 0.9 : 1,
      })}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 7, marginBottom: 11 }}>
        <TierChip tier={approval.tier} />
        {approval.environment ? (
          <>
            <Text style={[sans(500, 11, 1), { color: t.ink(0.34) }]}>·</Text>
            <Text
              numberOfLines={1}
              style={[sans(500, 11.5, 1), { color: t.ink(0.45), flexShrink: 1 }]}
            >
              {approval.environment}
            </Text>
          </>
        ) : null}
        <Text style={[mono(500, 11.5, 1), { color: clock, marginLeft: "auto" }]}>
          {hasExpiry && left > 0
            ? `${s.expiresInCard} ${formatCountdown(left, s)}`
            : formatCountdown(left, s)}
        </Text>
      </View>

      <Text style={[sans(600, 19, 1.25, -0.018), { color: t.inkHex }]}>{approval.message}</Text>
      <Text numberOfLines={2} style={[sans(400, 13.5, 1.45), { color: t.ink(0.55), marginTop: 6 }]}>
        {byLine(approval)}
      </Text>

      {hasExpiry ? (
        <View
          style={{
            marginTop: 13,
            height: 3,
            borderRadius: 2,
            backgroundColor: t.ink(0.07),
            overflow: "hidden",
          }}
        >
          <View
            style={{
              height: "100%",
              borderRadius: 2,
              width: `${Math.round(windowFraction(approval, now) * 1000) / 10}%`,
              backgroundColor: clock,
            }}
          />
        </View>
      ) : null}
    </Pressable>
  );
}
