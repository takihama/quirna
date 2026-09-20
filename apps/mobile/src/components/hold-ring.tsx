import { Animated } from "react-native";
import Svg, { Path } from "react-native-svg";

const AnimatedPath = Animated.createAnimatedComponent(Path);

/**
 * The mark's own outline, drawn clockwise from the top as the hold
 * progresses. It replaces the launch screen's glow: a stroke that says how
 * much is left, rather than a light that only says something is happening.
 *
 * The path is the logo's squircle offset outwards by `gap`, so the two
 * curves stay concentric; `strokeDasharray` set to the whole perimeter and
 * `strokeDashoffset` animated from it to zero is what draws it.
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
  // The stroke straddles the path, so the box grows by half of it on each side.
  const side = size + gap * 2;
  const box = side + width;
  const r = radius + gap;
  const o = width / 2;
  const edge = side - 2 * r;
  const perimeter = 4 * edge + 2 * Math.PI * r;
  // Clockwise from the top edge's midpoint: the eye starts where a clock does.
  const d = [
    `M ${o + side / 2} ${o}`,
    `H ${o + side - r}`,
    `A ${r} ${r} 0 0 1 ${o + side} ${o + r}`,
    `V ${o + side - r}`,
    `A ${r} ${r} 0 0 1 ${o + side - r} ${o + side}`,
    `H ${o + r}`,
    `A ${r} ${r} 0 0 1 ${o} ${o + side - r}`,
    `V ${o + r}`,
    `A ${r} ${r} 0 0 1 ${o + r} ${o}`,
    "Z",
  ].join(" ");

  return (
    <Svg width={box} height={box} style={{ position: "absolute" }} pointerEvents="none">
      <AnimatedPath
        d={d}
        fill="none"
        stroke={color}
        strokeWidth={width}
        strokeLinecap="round"
        strokeDasharray={perimeter}
        strokeDashoffset={Animated.multiply(
          Animated.subtract(1, progress as Animated.Value),
          perimeter,
        )}
      />
    </Svg>
  );
}
