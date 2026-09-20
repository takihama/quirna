import { Animated } from "react-native";
import Svg, { Path } from "react-native-svg";

const AnimatedPath = Animated.createAnimatedComponent(Path);

/**
 * A rounded box's own outline, drawn clockwise from the top as `progress`
 * goes 0 → 1: `strokeDasharray` set to the whole perimeter, with
 * `strokeDashoffset` animated from it down to zero.
 *
 * It is how the app shows a hold — on the Launch mark and on the decision
 * buttons — so the progress is the shape of the thing being held rather
 * than a bar somewhere near it.
 */
export function ProgressOutline({
  progress,
  color,
  width: boxWidth,
  height: boxHeight,
  radius,
  stroke = 3,
  inset = false,
}: {
  progress: Animated.AnimatedInterpolation<number> | Animated.Value;
  color: string;
  width: number;
  height: number;
  /** The box's corner radius, at the path's own size. */
  radius: number;
  stroke?: number;
  /** Keep the whole stroke inside the box, for a parent that clips. */
  inset?: boolean;
}) {
  if (boxWidth <= 0 || boxHeight <= 0) return null;
  // The stroke straddles the path: half of it falls outside unless inset.
  const o = stroke / 2;
  const w = inset ? boxWidth - stroke : boxWidth;
  const h = inset ? boxHeight - stroke : boxHeight;
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  const perimeter = 2 * (w - 2 * r) + 2 * (h - 2 * r) + 2 * Math.PI * r;
  // Clockwise from the top edge's midpoint: the eye starts where a clock does.
  const d = [
    `M ${o + w / 2} ${o}`,
    `H ${o + w - r}`,
    `A ${r} ${r} 0 0 1 ${o + w} ${o + r}`,
    `V ${o + h - r}`,
    `A ${r} ${r} 0 0 1 ${o + w - r} ${o + h}`,
    `H ${o + r}`,
    `A ${r} ${r} 0 0 1 ${o} ${o + h - r}`,
    `V ${o + r}`,
    `A ${r} ${r} 0 0 1 ${o + r} ${o}`,
    "Z",
  ].join(" ");

  return (
    <Svg
      width={inset ? boxWidth : boxWidth + stroke}
      height={inset ? boxHeight : boxHeight + stroke}
      style={{ position: "absolute" }}
      pointerEvents="none"
    >
      <AnimatedPath
        d={d}
        fill="none"
        stroke={color}
        strokeWidth={stroke}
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
