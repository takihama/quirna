import { useState } from "react";
import {
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { router } from "expo-router";
import { api } from "@/utils/api";
import { auth } from "@/utils/auth";
import { useAuth } from "@/utils/auth-context";
import { registerForPush } from "@/utils/push";
import { colors } from "@/theme/colors";

export function LoginScreen() {
  const [email, setEmail] = useState("");
  const [invite, setInvite] = useState("1234");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"invite" | "otp">("invite");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const session = useAuth();

  async function sendCode() {
    setBusy(true);
    setError(null);
    try {
      const result = await api.claimInvite(email.trim(), invite.trim());
      if (result.otp) setCode(result.otp);
      setStep("otp");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not claim invite");
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    setBusy(true);
    setError(null);
    try {
      const result = await api.verifyOtp(email.trim(), code.trim());
      await auth.setToken(result.token);
      await auth.setEmail(result.user.email);
      await registerForPush().catch(() => undefined);
      session.signIn();
      router.replace("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not verify code");
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.systemBackground }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ padding: 20, gap: 16 }}
      keyboardShouldPersistTaps="handled"
    >
      <TextInput
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        keyboardType="email-address"
        placeholder="Email"
        placeholderTextColor={colors.secondaryLabel}
        style={fieldStyle}
      />
      {step === "invite" ? (
        <TextInput
          value={invite}
          onChangeText={setInvite}
          autoCapitalize="none"
          placeholder="Invite (1234 local)"
          placeholderTextColor={colors.secondaryLabel}
          style={fieldStyle}
        />
      ) : (
        <TextInput
          value={code}
          onChangeText={setCode}
          keyboardType="number-pad"
          placeholder="One-time code"
          placeholderTextColor={colors.secondaryLabel}
          style={fieldStyle}
        />
      )}
      {error ? (
        <Text style={{ color: colors.systemRed }}>{error}</Text>
      ) : null}
      <Pressable
        onPress={step === "invite" ? sendCode : verify}
        disabled={busy}
        style={{
          backgroundColor: colors.systemBlue,
          padding: 14,
          borderRadius: 12,
          alignItems: "center",
        }}
      >
        <Text style={{ color: "#fff", fontWeight: "600" }}>
          {step === "invite" ? "Send code" : "Enter Checkpoint"}
        </Text>
      </Pressable>
    </ScrollView>
  );
}

const fieldStyle = {
  borderWidth: 1,
  borderColor: colors.separator,
  borderRadius: 12,
  padding: 14,
  color: colors.label,
  backgroundColor: colors.secondaryBackground,
};
