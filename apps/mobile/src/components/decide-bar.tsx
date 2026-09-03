import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "@/components/app-text";
import { colors, radius, spacing } from "@/theme";
import { brandColors } from "@/theme/colors";
import { useColorScheme } from "@/hooks/use-color-scheme";

type Props = {
  disabled?: boolean;
  onApprove: () => void;
  onDeny: () => void;
};

export function DecideBar({ disabled, onApprove, onDeny }: Props) {
  const insets = useSafeAreaInsets();
  const brand = brandColors(useColorScheme());

  return (
    <View
      style={{
        flexDirection: "row",
        gap: spacing.sm,
        paddingHorizontal: spacing.md,
        paddingTop: spacing.sm,
        paddingBottom: Math.max(insets.bottom, spacing.sm) + spacing.xs,
        backgroundColor: brand.canvas,
        borderTopWidth: 1,
        borderTopColor: colors.separator,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Deny"
        disabled={disabled}
        onPress={onDeny}
        style={{
          flex: 1,
          paddingVertical: 14,
          borderRadius: radius.full,
          alignItems: "center",
          borderWidth: 1,
          borderColor: brand.deny,
          opacity: disabled ? 0.5 : 1,
        }}
      >
        <AppText variant="headline" style={{ color: brand.deny }}>
          Deny
        </AppText>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Approve"
        disabled={disabled}
        onPress={onApprove}
        style={{
          flex: 1,
          paddingVertical: 14,
          borderRadius: radius.full,
          alignItems: "center",
          backgroundColor: brand.approve,
          opacity: disabled ? 0.5 : 1,
        }}
      >
        <AppText variant="headline" style={{ color: colors.onTint }}>
          Approve
        </AppText>
      </Pressable>
    </View>
  );
}
