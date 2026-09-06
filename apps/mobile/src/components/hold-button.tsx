import * as Haptics from "expo-haptics";
import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Pressable, Text, View } from "react-native";
import { sans } from "@/theme";
import { useTokens } from "@/utils/prefs";

export const HOLD_MS = 900;

type Phase = "idle" | "holding" | "verifying";

/**
 * Press-and-hold button from the design: a translucent white fill sweeps
 * left→right over HOLD_MS; releasing early cancels. When the sweep completes
 * the caller starts verification and the label reads "Verifying…".
 */
export function HoldButton({
  color,
  label,
  holdingLabel,
  verifyingLabel,
  phase,
  disabled,
  onComplete,
  onHoldStart,
  onHoldCancel,
}: {
  color: string;
  label: string;
  holdingLabel: string;
  verifyingLabel: string;
  phase: Phase;
  disabled?: boolean;
  onComplete: () => void;
  onHoldStart: () => void;
  onHoldCancel: () => void;
}) {
  const t = useTokens();
  const fill = useRef(new Animated.Value(0)).current;
  const [width, setWidth] = useState(0);
  const completed = useRef(false);

  useEffect(() => {
    if (phase === "idle") {
      fill.stopAnimation();
      fill.setValue(0);
    }
  }, [phase, fill]);

  function start() {
    if (disabled || phase !== "idle") return;
    completed.current = false;
    onHoldStart();
    if (process.env.EXPO_OS === "ios") {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    fill.setValue(0);
    Animated.timing(fill, {
      toValue: 1,
      duration: HOLD_MS,
      easing: Easing.linear,
      useNativeDriver: false,
    }).start(({ finished }) => {
      if (!finished) return;
      completed.current = true;
      if (process.env.EXPO_OS === "ios") {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      }
      onComplete();
    });
  }

  function end() {
    if (completed.current) return;
    fill.stopAnimation();
    fill.setValue(0);
    onHoldCancel();
  }

  const text =
    phase === "verifying" ? verifyingLabel : phase === "holding" ? holdingLabel : label;

  return (
    <Pressable
      onPressIn={start}
      onPressOut={end}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Press and hold"
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      style={{
        flex: 1,
        position: "relative",
        borderRadius: 15,
        borderCurve: "continuous",
        overflow: "hidden",
        backgroundColor: color,
        opacity: disabled ? 0.55 : 1,
      }}
    >
      <Animated.View
        pointerEvents="none"
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          bottom: 0,
          width: fill.interpolate({ inputRange: [0, 1], outputRange: [0, width || 1] }),
          backgroundColor: "rgba(255,255,255,.26)",
        }}
      />
      <View style={{ paddingVertical: 15, alignItems: "center" }}>
        <Text style={[sans(600, 15, 1), { color: t.onColor }]}>{text}</Text>
      </View>
    </Pressable>
  );
}
