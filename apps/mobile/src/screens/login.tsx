import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import type { Href } from "expo-router";
import { GateScreen } from "@/components/gate-screen";
import { TextField } from "@/components/text-field";
import { SolidButton } from "@/components/ui";
import { sans } from "@/theme";
import { api } from "@/utils/api";
import { auth } from "@/utils/auth";
import { useAuth } from "@/utils/auth-context";
import { usePrefs, useTokens } from "@/utils/prefs";
import { registerForPush } from "@/utils/push";

type Org = { id: string; name: string };

export function LoginScreen() {
  const { token: linkToken } = useLocalSearchParams<{ token?: string }>();
  const t = useTokens();
  const { t: s } = usePrefs();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [orgId, setOrgId] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [hint, setHint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const session = useAuth();

  const claimed = useRef<string | null>(null);

  async function finish(result: { token: string; user: { email: string } }) {
    await auth.setToken(result.token);
    await auth.setEmail(result.user.email);
    await registerForPush().catch(() => undefined);
    const next = await session.signIn();
    router.replace((next.pinSet ? "/" : "/setup-pin") as Href);
  }

  useEffect(() => {
    const token = Array.isArray(linkToken) ? linkToken[0] : linkToken;
    if (!token || claimed.current === token) return;
    claimed.current = token;
    let cancelled = false;
    setBusy(true);
    setError(null);
    void api
      .claimMagic(token)
      .then((result) => {
        if (!cancelled) return finish(result);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : s.couldNotOpenLink);
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
    };
    // Enroll links are one-shot; claim at most once per token.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkToken]);

  async function sendCode(nextOrgId = orgId) {
    setBusy(true);
    setError(null);
    try {
      const normalized = email.trim().toLowerCase();
      let selectedOrg = nextOrgId;
      let result = await api.requestOtp(normalized, selectedOrg || undefined);
      if (result.orgs?.length === 1 && !selectedOrg) {
        selectedOrg = result.orgs[0]!.id;
        setOrgs(result.orgs);
        setOrgId(selectedOrg);
        result = await api.requestOtp(normalized, selectedOrg);
      }
      if (result.orgs?.length) {
        setOrgs(result.orgs);
        setOrgId(result.orgs[0]!.id);
        setHint(s.pickOrg);
        return;
      }
      if (result.can_signup && !result.code_sent) {
        setHint(s.createOrgFirst);
        return;
      }
      if (!result.code_sent && !result.dev_otp) {
        setHint(s.checkInbox);
        return;
      }
      const devCode = result.dev_otp && __DEV__ ? result.dev_otp : "";
      setCode(devCode);
      setHint(devCode ? `${s.devCode}: ${devCode}` : `${s.codeSentTo} ${normalized}`);
      setStep("code");
    } catch (err) {
      setError(err instanceof Error ? err.message : s.couldNotSend);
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
      await finish(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : s.couldNotVerify);
    } finally {
      setBusy(false);
    }
  }

  return (
    <GateScreen subtitle={s.enrollHint}>
      <TextField
        label={s.email}
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        autoComplete="email"
        placeholder="you@company.com"
        editable={step === "email"}
      />
      {orgs.length > 1 ? (
        <View style={{ gap: 8 }}>
          {orgs.map((org) => {
            const selected = org.id === orgId;
            return (
              <Pressable
                key={org.id}
                onPress={() => setOrgId(org.id)}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                style={{
                  borderWidth: 1,
                  borderColor: selected ? t.solid : t.ink(0.14),
                  backgroundColor: t.card,
                  borderRadius: 14,
                  borderCurve: "continuous",
                  paddingVertical: 12,
                  paddingHorizontal: 14,
                }}
              >
                <Text style={[sans(500, 15, 1.3), { color: t.inkHex }]}>{org.name}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {step === "code" ? (
        <TextField
          label={s.code}
          value={code}
          onChangeText={setCode}
          keyboardType="number-pad"
          autoComplete="one-time-code"
          textContentType="oneTimeCode"
          placeholder="000000"
          maxLength={6}
        />
      ) : null}
      {hint ? (
        <Text style={[sans(400, 13, 1.45), { color: t.ink(0.5) }]}>{hint}</Text>
      ) : null}
      {error ? (
        <Text selectable style={[sans(500, 13, 1.4), { color: t.bad }]}>
          {error}
        </Text>
      ) : null}
      <SolidButton
        title={s.continue}
        onPress={step === "email" ? () => void sendCode() : () => void enter()}
        disabled={
          busy || (step === "email" ? email.trim().length === 0 : code.trim().length < 6)
        }
        loading={busy}
      />
      {step === "code" ? (
        <Pressable
          onPress={() => {
            setStep("email");
            setCode("");
            setError(null);
            setHint(null);
          }}
          style={{ alignItems: "center", paddingVertical: 8 }}
        >
          <Text style={[sans(500, 14, 1), { color: t.ink(0.5) }]}>{s.back}</Text>
        </Pressable>
      ) : null}
    </GateScreen>
  );
}
