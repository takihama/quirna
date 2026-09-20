import type { Animated } from "react-native";
import { ProgressOutline } from "@/components/progress-outline";

/**
 * The Launch mark's own squircle, offset outwards by `gap` so the two curves
 * stay concentric, drawn by the hold. It replaced the screen's glow: a
 * stroke that says how much is left, rather than a light that only says
 * something is happening.
 */
export function HoldRing({
  progress,
  color,
  size,
  radius,
  gap = 9,
  width = 3,
}: {
  progress: Animated.AnimatedInterpolation<number> | Animated.Value;
  color: string;
  /** The mark's side, so the ring can sit outside it. */
  size: number;
  /** The mark's corner radius. */
  radius: number;
  gap?: number;
  width?: number;
}) {
  const side = size + gap * 2;
  return (
    <ProgressOutline
      progress={progress}
      color={color}
      width={side}
      height={side}
      radius={radius + gap}
      stroke={width}
    />
  );
}
