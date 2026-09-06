import type { ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { tierLabel } from "@/i18n/strings";
import { mono, sans, tierBg, tierInk, type Tier } from "@/theme";
import { usePrefs, useTokens } from "@/utils/prefs";

/** White card with the design's 1px ink@8% border. */
export function Card({
  children,
  style,
  radius = 16,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  radius?: number;
}) {
  const t = useTokens();
  return (
    <View
      style={[
        {
          backgroundColor: t.card,
          borderWidth: 1,
          borderColor: t.line,
          borderRadius: radius,
          borderCurve: "continuous",
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

/** JetBrains Mono 10.5/600 uppercase tracking .12em at ink 40%. */
export function SectionLabel({
  children,
  style,
}: {
  children: string;
  style?: StyleProp<TextStyle>;
}) {
  const t = useTokens();
  return (
    <Text
      style={[
        mono(500, 10.5, 1, 0.12),
        { textTransform: "uppercase", color: t.ink(0.4) },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

/** Large screen title, optionally with the design's back chevron. */
export function ScreenTitle({
  title,
  onBack,
  right,
}: {
  title: string;
  onBack?: () => void;
  right?: ReactNode;
}) {
  const t = useTokens();
  const heading = (
    <Text
      numberOfLines={1}
      style={[sans(600, 30, 1.1, -0.025), { color: t.inkHex, flexShrink: 1 }]}
    >
      {title}
    </Text>
  );
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingTop: 10,
        paddingBottom: 18,
      }}
    >
      {onBack ? (
        <Pressable
          onPress={onBack}
          hitSlop={10}
          accessibilityRole="button"
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            opacity: pressed ? 0.6 : 1,
            flexShrink: 1,
          })}
        >
          <Text style={[sans(400, 30, 1.1), { color: t.ink(0.4) }]}>‹</Text>
          {heading}
        </Pressable>
      ) : (
        <View style={{ flex: 1, minWidth: 0 }}>{heading}</View>
      )}
      {right ? (
        <View style={{ marginLeft: "auto", flexDirection: "row", gap: 10 }}>{right}</View>
      ) : null}
    </View>
  );
}

/** 38×38 rounded-13 button at ink 5%, holding a hand-drawn glyph. */
export function IconButton({
  onPress,
  children,
  label,
}: {
  onPress: () => void;
  children: ReactNode;
  label: string;
}) {
  const t = useTokens();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        width: 38,
        height: 38,
        borderRadius: 13,
        borderCurve: "continuous",
        backgroundColor: t.ink(pressed ? 0.1 : 0.05),
        alignItems: "center",
        justifyContent: "center",
      })}
    >
      {children}
    </Pressable>
  );
}

/** Three shrinking lines: the design's Activity glyph. */
export function MenuGlyph() {
  const t = useTokens();
  const line = (width: `${number}%`) => (
    <View
      style={{
        height: 1.6,
        width,
        borderRadius: 1,
        backgroundColor: t.ink(0.55),
      }}
    />
  );
  return (
    <View style={{ width: 16, gap: 3.5 }}>
      {line("100%")}
      {line("72%")}
      {line("44%")}
    </View>
  );
}

/** Ring with a dot: the design's Settings glyph. */
export function ProfileGlyph() {
  const t = useTokens();
  return (
    <View
      style={{
        width: 16,
        height: 16,
        borderRadius: 8,
        borderWidth: 1.6,
        borderColor: t.ink(0.55),
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <View
        style={{ width: 5, height: 5, borderRadius: 2.5, backgroundColor: t.ink(0.55) }}
      />
    </View>
  );
}

/** 32×32 rounded-11 back button with a "‹". */
export function BackButton({ onPress }: { onPress: () => void }) {
  const t = useTokens();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Back"
      hitSlop={8}
      style={({ pressed }) => ({
        width: 32,
        height: 32,
        borderRadius: 11,
        borderCurve: "continuous",
        backgroundColor: t.ink(pressed ? 0.1 : 0.06),
        alignItems: "center",
        justifyContent: "center",
      })}
    >
      <Text style={[sans(500, 18, 1), { color: t.inkHex, marginTop: -2 }]}>‹</Text>
    </Pressable>
  );
}

/** Dot + uppercase mono label, optionally on the tinted tier background. */
export function TierChip({ tier, filled = false }: { tier: Tier; filled?: boolean }) {
  const t = useTokens();
  const { lang } = usePrefs();
  const ink = tierInk(t, tier);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: filled ? 6 : 7,
        ...(filled
          ? {
              paddingVertical: 5,
              paddingHorizontal: 9,
              borderRadius: 8,
              borderCurve: "continuous",
              backgroundColor: tierBg(t, tier),
            }
          : {}),
      }}
    >
      <View
        style={{
          width: filled ? 5 : 6,
          height: filled ? 5 : 6,
          borderRadius: 3,
          backgroundColor: ink,
        }}
      />
      <Text
        style={[
          mono(500, 10.5, 1, filled ? 0.09 : 0.11),
          { textTransform: "uppercase", color: ink },
        ]}
      >
        {tierLabel(tier, lang)}
      </Text>
    </View>
  );
}

/** Small grey chip: the policy name under each pending card. */
export function PolicyChip({ children }: { children: string }) {
  const t = useTokens();
  return (
    <View
      style={{
        alignSelf: "flex-start",
        paddingVertical: 5,
        paddingHorizontal: 9,
        borderRadius: 8,
        borderCurve: "continuous",
        backgroundColor: t.ink(0.05),
      }}
    >
      <Text style={[sans(500, 11.5, 1), { color: t.ink(0.62) }]}>{children}</Text>
    </View>
  );
}

/** 46×28 switch: ok when on, ink 16% when off. */
export function Toggle({
  value,
  onChange,
  disabled,
  label,
}: {
  value: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  const t = useTokens();
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      onPress={() => onChange(!value)}
      style={{
        width: 46,
        height: 28,
        borderRadius: 15,
        padding: 3,
        backgroundColor: value ? t.ok : t.ink(0.16),
        opacity: disabled ? 0.6 : 1,
        justifyContent: "center",
      }}
    >
      <View
        style={{
          width: 22,
          height: 22,
          borderRadius: 11,
          backgroundColor: "#FFFFFF",
          transform: [{ translateX: value ? 18 : 0 }],
          shadowColor: "#000",
          shadowOpacity: 0.25,
          shadowRadius: 2,
          shadowOffset: { width: 0, height: 1 },
          elevation: 2,
        }}
      />
    </Pressable>
  );
}

/** Full-width solid button: radius 15, 16px vertical padding, 15/600 text. */
export function SolidButton({
  title,
  onPress,
  loading,
  disabled,
  style,
}: {
  title: string;
  onPress?: () => void;
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const t = useTokens();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        {
          width: "100%",
          alignItems: "center",
          justifyContent: "center",
          paddingVertical: 16,
          borderRadius: 15,
          borderCurve: "continuous",
          backgroundColor: t.solid,
          opacity: disabled ? 0.55 : pressed ? 0.85 : 1,
          minHeight: 47,
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={t.onSolid} />
      ) : (
        <Text style={[sans(600, 15, 1), { color: t.onSolid }]}>{title}</Text>
      )}
    </Pressable>
  );
}

/** Row inside a settings card: label left, optional accessory right. */
/**
 * `emphasis`: 14/600 ink (the "Push notifications" row).
 * `selected`: 14/500 ink vs 14/500 ink 60% (language / appearance options).
 */
export function SettingsRow({
  label,
  onPress,
  right,
  emphasis = false,
  selected = false,
  last = false,
  paddingVertical = 14,
}: {
  label: string;
  onPress?: () => void;
  right?: ReactNode;
  emphasis?: boolean;
  selected?: boolean;
  last?: boolean;
  paddingVertical?: number;
}) {
  const t = useTokens();
  const content = (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingVertical,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: t.lineSoft,
      }}
    >
      <Text
        style={[
          sans(emphasis ? 600 : 500, 14, 1.3),
          { flex: 1, minWidth: 0, color: emphasis || selected ? t.inkHex : t.ink(0.6) },
        ]}
      >
        {label}
      </Text>
      {right}
    </View>
  );
  if (!onPress) return content;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}>
      {content}
    </Pressable>
  );
}

export function Checkmark({ visible }: { visible: boolean }) {
  const t = useTokens();
  return (
    <Text style={[sans(500, 14, 1), { color: t.ok, minWidth: 14, textAlign: "right" }]}>
      {visible ? "✓" : ""}
    </Text>
  );
}
