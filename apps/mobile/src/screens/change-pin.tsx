import { useState } from "react";
import { Pressable, Text } from "react-native";
import { router } from "expo-router";
import { GateScreen } from "@/components/gate-screen";
import { PinPad } from "@/components/pin-pad";
import { sans } from "@/theme";
import { useAuth } from "@/utils/auth-context";
import { pin } from "@/utils/pin";
import { usePrefs, useTokens } from "@/utils/prefs";

type Step = "current" | "next" | "confirm";

export function ChangePinScreen() {
  const t = useTokens();
  const { t: s } = usePrefs();
  const session = useAuth();
  const [step, setStep] = useState<Step>("current");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const value = step === "current" ? current : step === "next" ? next : confirm;
  const setValue =
    step === "current" ? setCurrent : step === "next" ? setNext : setConfirm;

  async function onComplete(code: string) {
    setError(null);
    if (step === "current") {
      if (!(await pin.verify(code))) {
        setCurrent("");
        setError(s.wrongPasscode);
        return;
      }
      setCurrent(code);
      setNext("");
      setStep("next");
      return;
    }
    if (step === "next") {
      setNext(code);
      setConfirm("");
      setStep("confirm");
      return;
    }
    if (code !== next) {
      setError(s.passcodeMismatch);
      setStep("next");
      setNext("");
      setConfirm("");
      return;
    }
    setBusy(true);
    try {
      await session.changePin(current, code);
      router.back();
    } catch (err) {
      setError(err instanceof Error ? err.message : s.couldNotChange);
      setStep("current");
      setCurrent("");
      setNext("");
      setConfirm("");
    } finally {
      setBusy(false);
    }
  }

  const copy =
    step === "current"
      ? s.currentPasscode
      : step === "next"
        ? s.newPasscode
        : s.confirmNewPasscode;

  return (
    <GateScreen>
      <Text style={[sans(600, 17, 1.3), { color: t.inkHex, textAlign: "center" }]}>{copy}</Text>
      <PinPad
        key={step}
        value={value}
        onChange={setValue}
        onComplete={(code) => void onComplete(code)}
        ink={t.inkHex}
        line={t.ink(0.14)}
        field={t.card}
      />
      {error ? (
        <Text selectable style={[sans(500, 13, 1.4), { color: t.bad, textAlign: "center" }]}>
          {error}
        </Text>
      ) : null}
      <Pressable
        onPress={() => router.back()}
        disabled={busy}
        style={{ alignItems: "center", paddingVertical: 8 }}
      >
        <Text style={[sans(500, 14, 1), { color: t.ink(0.5) }]}>{s.cancel}</Text>
      </Pressable>
    </GateScreen>
  );
}
