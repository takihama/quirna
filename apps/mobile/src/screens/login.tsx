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
  const [code, setCode] = useState("");
  const [orgs, setOrgs] = useState<{ id: string; name: string }[]>([]);
  const [orgId, setOrgId] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [hint, setHint] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const session = useAuth();

  async function sendCode() {
    setBusy(true);
    setError(null);
    try {
      const result = await api.requestOtp(
        email.trim().toLowerCase(),
        orgId || undefined,
      );
      if (result.orgs?.length) {
        setOrgs(result.orgs);
        setOrgId(result.orgs[0]!.id);
        setHint(
          result.can_signup
            ? "Pick an organization, or create a new one on the dashboard."
            : "Pick an organization, then send the code again.",
        );
        return;
      }
      if (result.can_signup) {
        setHint("Create the organization on the dashboard first.");
        return;
      }
      if (!result.code_sent) {
        setHint("If this email is on an org, check your inbox.");
        return;
      }
      setCode("");
      setHint(`Code sent to ${email.trim().toLowerCase()}`);
      setStep("code");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send code");
    } finally {
      setBusy(false);
    }
  }

  async function enter() {
    setBusy(true);
    setError(null);
    try {
      const result = await api.verifyOtp(
        email.trim().toLowerCase(),
        code.trim(),
        orgId || undefined,
      );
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
      {orgs.length > 1 ? (
        <View style={{ gap: 8 }}>
          {orgs.map((org) => (
            <Pressable
              key={org.id}
              onPress={() => setOrgId(org.id)}
              style={{
                ...fieldStyle,
                borderColor:
                  org.id === orgId ? colors.systemBlue : colors.separator,
              }}
            >
              <Text style={{ color: colors.label }}>
                {org.name} · {org.id.slice(0, 12)}…
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {step === "code" ? (
        <TextInput
          value={code}
          onChangeText={setCode}
          keyboardType="number-pad"
          placeholder="6-digit code"
          placeholderTextColor={colors.secondaryLabel}
          style={fieldStyle}
        />
      ) : null}
      <Text style={{ color: colors.secondaryLabel }}>{hint}</Text>
      {error ? (
        <Text style={{ color: colors.systemRed }}>{error}</Text>
      ) : null}
      <Pressable
        onPress={step === "email" ? sendCode : enter}
        disabled={busy}
        style={{
          backgroundColor: colors.systemBlue,
          padding: 14,
          borderRadius: 12,
          alignItems: "center",
        }}
      >
        <Text style={{ color: "#fff", fontWeight: "600" }}>
          {step === "email" ? "Send code" : "Enter Checkpoint"}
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
