import type { Href } from "expo-router";
import { router } from "expo-router";
import { useState } from "react";
import { Text } from "react-native";
import { GateScreen } from "@/components/gate-screen";
import { PinPad } from "@/components/pin-pad";
import { SolidButton } from "@/components/ui";
import { sans } from "@/theme";
import { useAuth } from "@/utils/auth-context";
import { usePrefs, useTokens } from "@/utils/prefs";

export function SetupPinScreen() {
  const t = useTokens();
  const { t: s } = usePrefs();
  const session = useAuth();
  const [step, setStep] = useState<"create" | "confirm">("create");
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(code: string) {
    if (step === "create") {
      setFirst(code);
      setSecond("");
      setStep("confirm");
      setError(null);
      return;
    }
    if (code !== first) {
      setSecond("");
      setError(s.passcodeMismatch);
      setStep("create");
      setFirst("");
      return;
    }
    setBusy(true);
    try {
      await session.completePinSetup(code);
      router.replace("/" as Href);
    } catch (err) {
      setError(err instanceof Error ? err.message : s.couldNotChange);
    } finally {
      setBusy(false);
    }
  }

  return (
    <GateScreen subtitle={s.passcodeIntro}>
      <Text style={[sans(600, 17, 1.3), { color: t.inkHex, textAlign: "center" }]}>
        {step === "create" ? s.createPasscode : s.confirmPasscode}
      </Text>
      <PinPad
        key={step}
        value={step === "create" ? first : second}
        onChange={step === "create" ? setFirst : setSecond}
        onComplete={(code) => void save(code)}
        ink={t.inkHex}
        line={t.ink(0.14)}
        field={t.card}
      />
      {error ? (
        <Text selectable style={[sans(500, 13, 1.4), { color: t.bad, textAlign: "center" }]}>
          {error}
        </Text>
      ) : null}
      {busy ? <SolidButton title={s.saving} loading disabled /> : null}
    </GateScreen>
  );
}
