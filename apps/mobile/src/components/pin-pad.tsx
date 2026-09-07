import { useEffect, useRef } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { sans } from "@/theme";

const LENGTH = 6;

type Props = {
  value: string;
  onChange: (value: string) => void;
  onComplete?: (value: string) => void;
  autoFocus?: boolean;
  ink: string;
  line: string;
  field: string;
};

export function PinPad({
  value,
  onChange,
  onComplete,
  autoFocus = true,
  ink,
  line,
  field,
}: Props) {
  const input = useRef<TextInput>(null);
  const completed = useRef(false);
  const digits = value.replace(/\D/g, "").slice(0, LENGTH);

  useEffect(() => {
    if (digits.length === LENGTH && !completed.current) {
      completed.current = true;
      onComplete?.(digits);
    }
    if (digits.length < LENGTH) completed.current = false;
  }, [digits, onComplete]);

  useEffect(() => {
    if (!autoFocus) return;
    // `autoFocus` on the hidden TextInput isn't reliable when this component
    // remounts right after a sibling PinPad unmounts (e.g. create -> confirm
    // step swap via `key`) — the keyboard dismiss/re-show races and can land
    // closed. Focus explicitly once mounted.
    const id = setTimeout(() => input.current?.focus(), 50);
    return () => clearTimeout(id);
  }, [autoFocus]);

  return (
    <Pressable onPress={() => input.current?.focus()}>
      <View style={{ flexDirection: "row", justifyContent: "center", gap: 8 }}>
        {Array.from({ length: LENGTH }, (_, index) => {
          const filled = index < digits.length;
          const active = index === digits.length;
          return (
            <View
              key={index}
              style={{
                width: 42,
                height: 50,
                borderRadius: 12,
                borderCurve: "continuous",
                borderWidth: 1,
                borderColor: active ? ink : line,
                backgroundColor: field,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={[sans(600, 22, 1), { color: ink }]}>{filled ? "•" : ""}</Text>
            </View>
          );
        })}
      </View>
      <TextInput
        ref={input}
        value={digits}
        onChangeText={(next) => onChange(next.replace(/\D/g, "").slice(0, LENGTH))}
        keyboardType="number-pad"
        autoComplete="off"
        importantForAutofill="no"
        caretHidden
        autoFocus={autoFocus}
        maxLength={LENGTH}
        style={{ position: "absolute", opacity: 0, height: 1, width: 1 }}
        accessibilityLabel="Six-digit passcode"
      />
    </Pressable>
  );
}
