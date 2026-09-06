import { Text, TextInput, View, type TextInputProps } from "react-native";
import { sans } from "@/theme";
import { useTokens } from "@/utils/prefs";

type Props = TextInputProps & { label: string };

export function TextField({ label, style, ...props }: Props) {
  const t = useTokens();
  return (
    <View style={{ gap: 6 }}>
      <Text style={[sans(500, 13, 1), { color: t.ink(0.5) }]}>{label}</Text>
      <TextInput
        placeholderTextColor={t.ink(0.35)}
        style={[
          sans(400, 16, 1.25),
          {
            borderWidth: 1,
            borderColor: t.ink(0.14),
            backgroundColor: t.card,
            color: t.inkHex,
            borderRadius: 14,
            borderCurve: "continuous",
            paddingVertical: 13,
            paddingHorizontal: 14,
          },
          style,
        ]}
        {...props}
      />
    </View>
  );
}
