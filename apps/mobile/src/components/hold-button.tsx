import * as Haptics from "expo-haptics";
import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Pressable, Text, View } from "react-native";
import { sans } from "@/theme";

export const HOLD_MS = 900;

type Phase = "idle" | "holding" | "verifying";

/**
 * Press-and-hold button from the design: an outlined pill whose tinted fill
 * sweeps left→right over HOLD_MS; releasing early cancels. When the sweep
 * completes the caller starts verification and the label reads "Verifying…".
 *
 * `tone` is the text/border color, `border`/`fill`/`background` the canvas's
 * rgba tints for that button (approve: green at .7/.2/.06; reject: red at
 * .55/.18/transparent).
 */
export function HoldButton({
  tone,
  border,
  fill,
  background = "transparent",
  label,
  holdingLabel,
  verifyingLabel,
  phase,
  disabled,
  onComplete,
  onHoldStart,
  onHoldCancel,
}: {
  tone: string;
  border: string;
  fill: string;
  background?: string;
  label: string;
  holdingLabel: string;
  verifyingLabel: string;
  phase: Phase;
  disabled?: boolean;
  onComplete: () => void;
  onHoldStart: () => void;
  onHoldCancel: () => void;
}) {
  const sweep = useRef(new Animated.Value(0)).current;
  const [width, setWidth] = useState(0);
  const completed = useRef(false);

  useEffect(() => {
    if (phase === "idle") {
      sweep.stopAnimation();
      sweep.setValue(0);
    }
  }, [phase, sweep]);

  function start() {
    if (disabled || phase !== "idle") return;
    completed.current = false;
    onHoldStart();
    if (process.env.EXPO_OS === "ios") {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    sweep.setValue(0);
    Animated.timing(sweep, {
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
    sweep.stopAnimation();
    sweep.setValue(0);
    onHoldCancel();
  }

  const text = phase === "verifying" ? verifyingLabel : phase === "holding" ? holdingLabel : label;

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
        borderWidth: 1,
        borderColor: border,
        backgroundColor: background,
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
          width: sweep.interpolate({ inputRange: [0, 1], outputRange: [0, width || 1] }),
          backgroundColor: fill,
        }}
      />
      <View style={{ paddingVertical: 15, alignItems: "center" }}>
        <Text style={[sans(600, 15, 1), { color: tone }]}>{text}</Text>
      </View>
    </Pressable>
  );
}
