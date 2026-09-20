import { StatusBar } from "expo-status-bar";
import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ConfirmPin } from "@/components/confirm-pin";
import { HoldRing } from "@/components/hold-ring";
import { LOGO_RADIUS_RATIO, Logo } from "@/components/logo";
import { sans } from "@/theme";
import { useAuth } from "@/utils/auth-context";
import { authenticate, hasBiometrics } from "@/utils/biometrics";
import { pin } from "@/utils/pin";
import { usePrefs, useTokens } from "@/utils/prefs";

const HOLD_MS = 900;
const LOGO_SIZE = 104;
/** A whole ring: what verifying and unlocked both show. */
const FULL = new Animated.Value(1);

type Phase = "idle" | "holding" | "verifying" | "unlocked";

/**
 * The design's Launch screen: the mark, "Quirna", and a hold-to-unlock
 * pill. The hold draws the mark's own outline, clockwise from the top, so
 * the progress sits where the thumb is not. Holding runs the OS biometric
 * prompt; the passcode sheet is the fallback. The ring turns green and the
 * pill reads "Unlocked" for a beat before the app opens.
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
  // The ring is the only progress on the screen: empty at rest, drawn by the
  // hold, whole while verifying and once unlocked.
  const ringProgress = unlocked || busy ? FULL : sweep;
  const ringColor = unlocked ? t.ok : t.warn;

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
          <HoldRing
            progress={ringProgress}
            color={ringColor}
            size={LOGO_SIZE}
            radius={Math.round(LOGO_SIZE * LOGO_RADIUS_RATIO)}
          />
          <Logo size={LOGO_SIZE} />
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
