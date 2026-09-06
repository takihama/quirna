import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PinPad } from "@/components/pin-pad";
import { sans } from "@/theme";
import { usePrefs, useTokens } from "@/utils/prefs";

type Props = {
  title: string;
  detail: string;
  error?: string | null;
  onCancel: () => void;
  onComplete: (code: string) => void;
};

/** Bottom sheet asking for the local passcode (biometric fallback). */
export function ConfirmPin({ title, detail, error, onCancel, onComplete }: Props) {
  const t = useTokens();
  const { t: s } = usePrefs();
  const insets = useSafeAreaInsets();
  const [code, setCode] = useState("");

  useEffect(() => {
    if (error) setCode("");
  }, [error]);

  return (
    <View
      style={{
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        backgroundColor: "rgba(8,7,6,.45)",
        zIndex: 40,
      }}
    >
      <Pressable style={{ flex: 1 }} onPress={onCancel} accessibilityLabel={s.cancel} />
      <KeyboardAvoidingView behavior={process.env.EXPO_OS === "ios" ? "padding" : undefined}>
        <View
          style={{
            backgroundColor: t.card,
            borderTopLeftRadius: 28,
            borderTopRightRadius: 28,
            borderCurve: "continuous",
            paddingHorizontal: 24,
            paddingTop: 26,
            paddingBottom: Math.max(insets.bottom, 16) + 6,
            gap: 16,
          }}
        >
          <Text style={[sans(600, 20, 1.25, -0.02), { color: t.inkHex }]}>{title}</Text>
          <Text style={[sans(400, 14, 1.45), { color: t.ink(0.65) }]}>{detail}</Text>
          <PinPad
            value={code}
            onChange={setCode}
            onComplete={onComplete}
            ink={t.inkHex}
            line={t.ink(0.14)}
            field={t.paper}
          />
          {error ? (
            <Text selectable style={[sans(500, 13, 1.3), { color: t.bad }]}>
              {error}
            </Text>
          ) : null}
          <Pressable
            onPress={onCancel}
            style={({ pressed }) => ({
              alignSelf: "flex-end",
              paddingVertical: 11,
              paddingHorizontal: 18,
              borderRadius: 20,
              backgroundColor: t.ink(pressed ? 0.12 : 0.08),
            })}
          >
            <Text style={[sans(500, 14, 1), { color: t.inkHex }]}>{s.cancel}</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}
