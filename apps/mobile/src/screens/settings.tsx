import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Constants from "expo-constants";
import { router } from "expo-router";
import type { Href } from "expo-router";
import { useEffect, useState } from "react";
import { Linking, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LANGUAGES, LANGUAGE_LABELS } from "@/i18n/strings";
import { Card, Checkmark, ScreenTitle, SectionLabel, SettingsRow, Toggle } from "@/components/ui";
import { mono, sans } from "@/theme";
import { api, type Me } from "@/utils/api";
import { initials } from "@/utils/approval-copy";
import { useAuth } from "@/utils/auth-context";
import { usePrefs, useTokens, type ThemePref } from "@/utils/prefs";
import { pushPermission, setPushEnabled } from "@/utils/push";

const TERMS_URL = process.env.EXPO_PUBLIC_TERMS_URL ?? "https://checkpoint.example/terms";
const PRIVACY_URL = process.env.EXPO_PUBLIC_PRIVACY_URL ?? "https://checkpoint.example/privacy";

export function SettingsScreen() {
  const t = useTokens();
  const { t: s, lang, setLang, theme, setTheme } = usePrefs();
  const insets = useSafeAreaInsets();
  const session = useAuth();
  const queryClient = useQueryClient();
  const me = useQuery({ queryKey: ["me"], queryFn: api.me });
  const [pushDenied, setPushDenied] = useState(false);

  useEffect(() => {
    void pushPermission().then((status) => setPushDenied(status === "denied"));
  }, []);

  const togglePush = useMutation({
    mutationFn: (enabled: boolean) => setPushEnabled(enabled),
    onMutate: (enabled) => {
      queryClient.setQueryData(["me"], (current: Me | undefined) =>
        current
          ? { ...current, device: { ...current.device, push_enabled: enabled } }
          : current,
      );
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["me"] });
      void pushPermission().then((status) => setPushDenied(status === "denied"));
    },
  });

  const user = me.data?.user;
  const name = user?.name?.trim() || user?.email || "";
  const role = user?.role === "admin" ? s.roleAdmin : s.roleApprover;
  const orgName = me.data?.org?.name ?? "";
  const pushOn = me.data?.device.push_enabled ?? true;

  const themes: { key: ThemePref; label: string }[] = [
    { key: "system", label: s.matchSystem },
    { key: "light", label: s.light },
    { key: "dark", label: s.dark },
  ];

  return (
    <View style={{ flex: 1, backgroundColor: t.paper }}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingTop: insets.top + 8,
          paddingHorizontal: 18,
          paddingBottom: insets.bottom + 22,
        }}
      >
        <ScreenTitle title={s.settings} onBack={() => router.back()} />

        <View style={{ paddingBottom: 16, flexDirection: "row", alignItems: "center", gap: 13 }}>
          <View
            style={{
              width: 52,
              height: 52,
              borderRadius: 26,
              backgroundColor: t.solid,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={[sans(600, 17, 1), { color: t.onSolid }]}>
              {name ? initials(name) : ""}
            </Text>
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={[sans(600, 20, 1.2, -0.02), { color: t.inkHex }]}>
              {name}
            </Text>
            <Text
              numberOfLines={1}
              style={[sans(400, 13, 1.35), { color: t.ink(0.52), marginTop: 3 }]}
            >
              {user ? `${role}${orgName ? ` · ${orgName}` : ""}` : ""}
            </Text>
          </View>
        </View>

        <Card style={{ marginTop: 14, paddingVertical: 2, paddingHorizontal: 15 }}>
          <SettingsRow
            label={s.pushNotifications}
            emphasis
            paddingVertical={15}
            right={
              <Toggle
                label={s.pushNotifications}
                value={pushOn}
                disabled={togglePush.isPending || !me.data}
                onChange={(next) => togglePush.mutate(next)}
              />
            }
          />
          <SettingsRow
            label={s.changePasscode}
            emphasis
            last
            paddingVertical={15}
            onPress={() => router.push("/change-pin" as Href)}
            right={<Text style={[sans(400, 18, 1), { color: t.ink(0.35) }]}>›</Text>}
          />
        </Card>
        {pushDenied && pushOn ? (
          <Text style={[sans(400, 12.5, 1.4), { color: t.warn, marginTop: 8 }]}>
            {s.pushDenied}
          </Text>
        ) : null}

        <SectionLabel style={{ marginTop: 24 }}>{s.language}</SectionLabel>
        <Card style={{ marginTop: 8, paddingVertical: 2, paddingHorizontal: 15 }}>
          {LANGUAGES.map((code, index) => (
            <SettingsRow
              key={code}
              label={LANGUAGE_LABELS[code]}
              selected={lang === code}
              last={index === LANGUAGES.length - 1}
              onPress={() => setLang(code)}
              right={<Checkmark visible={lang === code} />}
            />
          ))}
        </Card>

        <SectionLabel style={{ marginTop: 24 }}>{s.appearance}</SectionLabel>
        <Card style={{ marginTop: 8, paddingVertical: 2, paddingHorizontal: 15 }}>
          {themes.map((option, index) => (
            <SettingsRow
              key={option.key}
              label={option.label}
              selected={theme === option.key}
              last={index === themes.length - 1}
              onPress={() => setTheme(option.key)}
              right={<Checkmark visible={theme === option.key} />}
            />
          ))}
        </Card>

        <Pressable
          onPress={async () => {
            await session.signOut();
            queryClient.clear();
            router.replace("/login");
          }}
          accessibilityRole="button"
          style={({ pressed }) => ({
            marginTop: 22,
            alignItems: "center",
            padding: 15,
            borderRadius: 14,
            borderCurve: "continuous",
            borderWidth: 1,
            borderColor: "rgba(142,43,28,.2)",
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <Text style={[sans(600, 13.5, 1), { color: t.bad }]}>{s.signOut}</Text>
        </Pressable>

        <View style={{ marginTop: 26, flexDirection: "row", justifyContent: "center", gap: 18 }}>
          <Pressable onPress={() => void Linking.openURL(TERMS_URL)}>
            <Text style={[sans(400, 11.5, 1), { color: t.ink(0.42) }]}>{s.termsOfService}</Text>
          </Pressable>
          <Pressable onPress={() => void Linking.openURL(PRIVACY_URL)}>
            <Text style={[sans(400, 11.5, 1), { color: t.ink(0.42) }]}>{s.privacyPolicy}</Text>
          </Pressable>
        </View>
        <Text style={[mono(500, 10.5, 1), { color: t.ink(0.28), textAlign: "center", marginTop: 10 }]}>
          {s.appName} {Constants.expoConfig?.version ?? ""}
        </Text>
      </ScrollView>
    </View>
  );
}
