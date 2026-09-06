import {
  InstrumentSans_400Regular,
  InstrumentSans_500Medium,
  InstrumentSans_600SemiBold,
  InstrumentSans_700Bold,
} from "@expo-google-fonts/instrument-sans";
import {
  JetBrainsMono_400Regular,
  JetBrainsMono_500Medium,
} from "@expo-google-fonts/jetbrains-mono";
import { useFonts } from "expo-font";
import type { TextStyle } from "react-native";

/**
 * React Native picks a font file per family name, not per weight, so each
 * weight the design uses gets its own family. `sans(600)` → InstrumentSans_600SemiBold.
 */
export const FONT_FILES = {
  InstrumentSans_400Regular,
  InstrumentSans_500Medium,
  InstrumentSans_600SemiBold,
  InstrumentSans_700Bold,
  JetBrainsMono_400Regular,
  JetBrainsMono_500Medium,
} as const;

export type SansWeight = 400 | 500 | 600 | 700;
export type MonoWeight = 400 | 500;

const SANS: Record<SansWeight, string> = {
  400: "InstrumentSans_400Regular",
  500: "InstrumentSans_500Medium",
  600: "InstrumentSans_600SemiBold",
  700: "InstrumentSans_700Bold",
};

const MONO: Record<MonoWeight, string> = {
  400: "JetBrainsMono_400Regular",
  500: "JetBrainsMono_500Medium",
};

/** `font: 600 19px/1.25 'Instrument Sans'` → sans(600, 19, 1.25). */
export function sans(
  weight: SansWeight,
  size: number,
  lineHeight?: number,
  letterSpacingEm?: number,
): TextStyle {
  return {
    fontFamily: SANS[weight],
    fontSize: size,
    ...(lineHeight ? { lineHeight: Math.round(size * lineHeight * 100) / 100 } : {}),
    ...(letterSpacingEm ? { letterSpacing: size * letterSpacingEm } : {}),
  };
}

export function mono(
  weight: MonoWeight,
  size: number,
  lineHeight?: number,
  letterSpacingEm?: number,
): TextStyle {
  return {
    fontFamily: MONO[weight],
    fontSize: size,
    ...(lineHeight ? { lineHeight: Math.round(size * lineHeight * 100) / 100 } : {}),
    ...(letterSpacingEm ? { letterSpacing: size * letterSpacingEm } : {}),
  };
}

export function useDesignFonts(): boolean {
  const [loaded, error] = useFonts(FONT_FILES);
  // If a font fails we still render with the system fallback rather than hang.
  return loaded || Boolean(error);
}
