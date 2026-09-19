import { StatusBar } from "expo-status-bar";
import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ConfirmPin } from "@/components/confirm-pin";
import { Logo } from "@/components/logo";
import { sans } from "@/theme";
import { useAuth } from "@/utils/auth-context";
import { authenticate, hasBiometrics } from "@/utils/biometrics";
import { pin } from "@/utils/pin";
import { usePrefs, useTokens } from "@/utils/prefs";

const HOLD_MS = 900;

type Phase = "idle" | "holding" | "verifying" | "unlocked";

/**
 * The design's Launch screen: the mark, "Quirna", and a hold-to-unlock
 * pill; an amber glow comes up behind the mark as the hold progresses. Holding runs the OS biometric prompt; the passcode
 * sheet is the fallback. The glow turns green and the pill reads "Unlocked"
 * for a beat before the app opens.
 */
export function LockScreen() {
  const t = useTokens();
  const { t: s, scheme } = usePrefs();
  const insets = useSafeAreaInsets();
  const session = useAuth();

  const [phase, setPhase] = useState<Phase>("idle");
  const [askPin, setAskPin] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const sweep = useRef(new Animated.Value(0)).current;
  const [width, setWidth] = useState(0);
  const completed = useRef(false);
  const doneTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (doneTimer.current) clearTimeout(doneTimer.current);
    },
    [],
  );

  function finish() {
    setPhase("unlocked");
    doneTimer.current = setTimeout(() => session.unlock(), 600);
  }

  async function verify() {
    setPhase("verifying");
    if (await hasBiometrics()) {
      const ok = await authenticate(s.unlockPrompt);
      if (ok) {
        finish();
        return;
      }
    }
    setPinError(null);
    setAskPin(true);
  }

  function holdStart() {
    if (phase !== "idle") return;
    completed.current = false;
    setPhase("holding");
    sweep.setValue(0);
    Animated.timing(sweep, {
      toValue: 1,
      duration: HOLD_MS,
      easing: Easing.linear,
      useNativeDriver: false,
    }).start(({ finished }) => {
      if (!finished) return;
      completed.current = true;
      void verify();
    });
  }

  function holdEnd() {
    if (completed.current) return;
    sweep.stopAnimation();
    sweep.setValue(0);
    setPhase("idle");
  }

  function cancelPin() {
    setAskPin(false);
    sweep.setValue(0);
    setPhase("idle");
  }

  async function unlockWithPin(code: string) {
    if (!(await pin.verify(code))) {
      setPinError(s.wrongPasscode);
      return;
    }
    setAskPin(false);
    finish();
  }

  const unlocked = phase === "unlocked";
  const busy = phase === "verifying";
  const label = unlocked ? s.unlocked : busy ? s.verifying : s.unlock;
  const border = unlocked
    ? "rgba(127,191,158,.7)"
    : busy || phase === "holding"
      ? "rgba(224,163,62,.7)"
      : t.ink(0.26);
  const fillColor = unlocked ? "rgba(127,191,158,.16)" : "rgba(224,163,62,.16)";
  const fillWidth =
    unlocked || busy ? width : sweep.interpolate({ inputRange: [0, 1], outputRange: [0, width] });
  // The glow is off at rest and comes up with the hold — 40% the moment a
  // finger lands, full at the end — then stays lit while verifying.
  const haloOpacity =
    unlocked || busy
      ? 1
      : phase === "holding"
        ? sweep.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] })
        : 0;

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: t.paper,
        paddingHorizontal: 24,
        paddingTop: insets.top,
        paddingBottom: Math.max(insets.bottom, 16) + 24,
        justifyContent: "flex-end",
      }}
    >
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      {/* Centred on the screen, not in the space above the pill, so the mark
          sits where the OS splash left it. */}
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          top: 0,
          bottom: 0,
          left: 0,
          right: 0,
          alignItems: "center",
          justifyContent: "center",
          gap: 20,
        }}
      >
        <View style={{ alignItems: "center", justifyContent: "center" }}>
          <Animated.View
            style={{
              position: "absolute",
              alignItems: "center",
              justifyContent: "center",
              opacity: haloOpacity,
            }}
          >
            <Halo
              color={unlocked ? t.haloOk : t.haloAmber}
              soft={unlocked ? t.haloOkSoft : t.haloAmberSoft}
            />
          </Animated.View>
          <Logo />
        </View>
        <Text style={[sans(600, 30, 1.1, -0.03), { color: t.inkHex }]}>{s.appName}</Text>
      </View>

      <Pressable
        onPressIn={holdStart}
        onPressOut={holdEnd}
        disabled={busy || unlocked}
        accessibilityRole="button"
        accessibilityLabel={s.unlock}
        accessibilityHint="Press and hold"
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        style={{
          width: "100%",
          height: 56,
          borderRadius: 28,
          borderWidth: 1,
          borderColor: border,
          overflow: "hidden",
          justifyContent: "center",
        }}
      >
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            bottom: 0,
            width: fillWidth,
            backgroundColor: fillColor,
          }}
        />
        <Text
          style={[
            sans(500, 13.5, 1, 0.01),
            { textAlign: "center", color: unlocked ? t.ok : t.inkHex },
          ]}
        >
          {label}
        </Text>
      </Pressable>

      {askPin ? (
        <ConfirmPin
          title={s.enterPasscode}
          detail={s.passcodeFallbackHint}
          error={pinError}
          onCancel={cancelPin}
          onComplete={(code) => void unlockWithPin(code)}
        />
      ) : null}
    </View>
  );
}

/**
 * The canvas draws a 420px radial gradient behind the mark. React Native has
 * no radial gradients without a native module, so a stack of translucent
 * discs, each a little smaller than the last, stands in for it: one layer at
 * the rim, all of them at the centre.
 */
export function Halo({ color, soft, size = 420 }: { color: string; soft: string; size?: number }) {
  const steps = 9;
  return (
    <>
      {Array.from({ length: steps }, (_, i) => {
        const d = size * (1 - i / (steps + 1));
        return (
          <View
            key={d}
            pointerEvents="none"
            style={{
              position: "absolute",
              width: d,
              height: d,
              borderRadius: d / 2,
              backgroundColor: i < 3 ? soft : color,
              opacity: 0.3,
            }}
          />
        );
      })}
    </>
  );
}
