import { View } from "react-native";

/**
 * The outcome screens' radial glow. React Native has no radial gradients
 * without a native module, so a stack of translucent discs, each a little
 * smaller than the last, stands in for it: one layer at the rim, all of them
 * at the centre.
 */
export function Halo({ color, soft, size = 420 }: { color: string; soft: string; size?: number }) {
  const steps = 9;
  return (
    <>
      {Array.from({ length: steps }, (_, i) => {
        const d = size * (1 - i / (steps + 1));
        return (
          <View
            key={d}
            pointerEvents="none"
            style={{
              position: "absolute",
              width: d,
              height: d,
              borderRadius: d / 2,
              backgroundColor: i < 3 ? soft : color,
              opacity: 0.3,
            }}
          />
        );
      })}
    </>
  );
}
