import { useQuery } from "@tanstack/react-query";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ConfirmPin } from "@/components/confirm-pin";
import { Logo } from "@/components/logo";
import { SolidButton } from "@/components/ui";
import { sans } from "@/theme";
import { api } from "@/utils/api";
import { authenticate, hasBiometrics } from "@/utils/biometrics";
import { pin } from "@/utils/pin";
import { usePrefs, useTokens } from "@/utils/prefs";
import { useAuth } from "@/utils/auth-context";

/**
 * The design's Launch screen: mark, "Checkpoint", organization name, Unlock.
 * Unlock runs the OS biometric prompt; the passcode sheet is the fallback.
 */
export function LockScreen() {
  const t = useTokens();
  const { t: s, scheme } = usePrefs();
  const insets = useSafeAreaInsets();
  const session = useAuth();
  const me = useQuery({ queryKey: ["me"], queryFn: api.me, staleTime: 60_000 });

  const prompted = useRef(false);
  const [busy, setBusy] = useState(false);
  const [askPin, setAskPin] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);

  const unlock = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (await hasBiometrics()) {
        const ok = await authenticate(s.unlockPrompt);
        if (ok) {
          session.unlock();
          return;
        }
      }
      setPinError(null);
      setAskPin(true);
    } finally {
      setBusy(false);
    }
  }, [busy, session, s.unlockPrompt]);

  useEffect(() => {
    if (prompted.current) return;
    prompted.current = true;
    void unlock();
    // Prompt once when the lock screen mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function unlockWithPin(code: string) {
    if (!(await pin.verify(code))) {
      setPinError(s.wrongPasscode);
      return;
    }
    setAskPin(false);
    session.unlock();
  }

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: t.paper,
        paddingHorizontal: 24,
        paddingTop: insets.top,
        paddingBottom: Math.max(insets.bottom, 16) + 24,
        justifyContent: "space-between",
      }}
    >
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 20 }}>
        <Logo />
        <View style={{ alignItems: "center" }}>
          <Text style={[sans(600, 30, 1.1, -0.03), { color: t.inkHex }]}>{s.appName}</Text>
          <Text style={[sans(400, 13.5, 1.45), { color: t.ink(0.5), marginTop: 8 }]}>
            {me.data?.org?.name ?? " "}
          </Text>
        </View>
      </View>
      <SolidButton
        title={busy ? s.verifying : s.unlock}
        onPress={() => void unlock()}
        disabled={busy}
      />
      {askPin ? (
        <ConfirmPin
          title={s.enterPasscode}
          detail={s.passcodeFallbackHint}
          error={pinError}
          onCancel={() => setAskPin(false)}
          onComplete={(code) => void unlockWithPin(code)}
        />
      ) : null}
    </View>
  );
}
