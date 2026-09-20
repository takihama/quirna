import { View } from "react-native";
import { useTokens } from "@/utils/prefs";

/** The mark's corner radius as a share of its side; the hold ring offsets it. */
export const LOGO_RADIUS_RATIO = 0.327;

/** Solid rounded square with an outlined inner square: the design's app mark. */
export function Logo({ size = 104 }: { size?: number }) {
  const t = useTokens();
  const inner = Math.round(size * LOGO_RADIUS_RATIO);
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * LOGO_RADIUS_RATIO),
        borderCurve: "continuous",
        backgroundColor: t.solid,
        alignItems: "center",
        justifyContent: "center",
        shadowColor: t.inkHex,
        shadowOpacity: 0.25,
        shadowRadius: 18,
        shadowOffset: { width: 0, height: 12 },
        elevation: 6,
      }}
    >
      <View
        style={{
          width: inner,
          height: inner,
          borderRadius: Math.round(inner * 0.3),
          borderCurve: "continuous",
          borderWidth: 2.6,
          borderColor: t.onSolid,
        }}
      />
    </View>
  );
}
