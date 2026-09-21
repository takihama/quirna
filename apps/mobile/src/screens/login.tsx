import type { Href } from "expo-router";
import { router, useLocalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  type TextInputProps,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Logo } from "@/components/logo";
import { sans } from "@/theme";
import { api } from "@/utils/api";
import { auth } from "@/utils/auth";
import { useAuth } from "@/utils/auth-context";
import { usePrefs, useTokens } from "@/utils/prefs";
import { enrollDevice } from "@/utils/push";

type Org = { id: string; name: string };

/**
 * The canvas's Sign in: the mark, "Quirna / Sign in", one email field and a
 * Continue that fills in once the address looks like one. The product's flow
 * underneath is unchanged — a six-digit code, an org picker when the email is
 * in several, and enroll links claimed on arrival. The canvas's "Continue
 * with Google" is not here: the phone has no native Google sign-in yet.
 */
export function LoginScreen() {
  const { token: linkToken } = useLocalSearchParams<{ token?: string }>();
  const t = useTokens();
  const { t: s, scheme } = usePrefs();
  const insets = useSafeAreaInsets();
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
    await enrollDevice({ ask: true }).catch(() => undefined);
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

  const valid = step === "email" ? email.includes("@") : code.trim().length === 6;
  // Why they are here, when they did not come here on purpose: an ended
  // session or one this phone could not read. A live hint always wins — by
  // then they are mid sign-in and the reason is history.
  const message =
    hint ??
    (session.notice === "expired"
      ? s.sessionEnded
      : session.notice === "unreadable"
        ? s.sessionUnreadable
        : null);

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: t.paper,
        paddingHorizontal: 24,
        paddingTop: insets.top,
        paddingBottom: Math.max(insets.bottom, 16) + 18,
      }}
    >
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      <ScrollView
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: "center",
          gap: 24,
          paddingVertical: 24,
        }}
      >
        <View style={{ alignSelf: "center" }}>
          <Logo size={56} />
        </View>
        <View style={{ alignItems: "center" }}>
          <Text style={[sans(600, 28, 1.1, -0.03), { color: t.inkHex }]}>{s.appName}</Text>
          <Text style={[sans(400, 15, 1.5), { color: t.ink(0.55), marginTop: 10 }]}>
            {s.signInTitle}
          </Text>
        </View>

        <View style={{ gap: 10 }}>
          <Field
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            autoComplete="email"
            placeholder={s.email}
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
                      height: 52,
                      justifyContent: "center",
                      paddingHorizontal: 16,
                      borderWidth: 1,
                      borderColor: selected ? t.solid : t.ink(0.2),
                      borderRadius: 12,
                      borderCurve: "continuous",
                    }}
                  >
                    <Text style={[sans(500, 15, 1.3), { color: t.inkHex }]}>{org.name}</Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
          {step === "code" ? (
            <Field
              value={code}
              onChangeText={setCode}
              keyboardType="number-pad"
              autoComplete="one-time-code"
              textContentType="oneTimeCode"
              placeholder={s.code}
              maxLength={6}
            />
          ) : null}
          {message ? (
            <Text style={[sans(400, 13, 1.45), { color: t.ink(0.5) }]}>{message}</Text>
          ) : null}
          {error ? (
            <Text selectable style={[sans(500, 13, 1.4), { color: t.bad }]}>
              {error}
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={s.continue}
            disabled={busy || !valid}
            onPress={step === "email" ? () => void sendCode() : () => void enter()}
            style={({ pressed }) => ({
              height: 52,
              borderRadius: 12,
              borderCurve: "continuous",
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: valid && !busy ? t.solid : t.ink(0.12),
              opacity: pressed ? 0.85 : 1,
            })}
          >
            {busy ? (
              <ActivityIndicator color={t.ink(0.5)} />
            ) : (
              <Text style={[sans(500, 15, 1), { color: valid ? t.onSolid : t.ink(0.5) }]}>
                {s.continue}
              </Text>
            )}
          </Pressable>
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
        </View>
      </ScrollView>
      <Text style={[sans(400, 12.5, 1.5), { color: t.ink(0.4), textAlign: "center" }]}>
        {s.inviteFirst}
      </Text>
    </View>
  );
}

/** The canvas's 52pt field: hairline border, no label, the placeholder says what it is. */
function Field(props: TextInputProps) {
  const t = useTokens();
  return (
    <TextInput
      placeholderTextColor={t.ink(0.4)}
      {...props}
      style={[
        sans(400, 15, 1.2),
        {
          height: 52,
          paddingHorizontal: 16,
          borderWidth: 1,
          borderColor: t.ink(0.2),
          borderRadius: 12,
          borderCurve: "continuous",
          color: t.inkHex,
        },
      ]}
    />
  );
}
