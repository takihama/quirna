import { Platform, PlatformColor, type ColorValue } from "react-native";

function semantic(iosName: string, fallback: string): ColorValue {
  if (process.env.EXPO_OS === "ios") return PlatformColor(iosName);
  return fallback;
}

export const colors = {
  label: semantic("label", "#1B2430"),
  secondaryLabel: semantic("secondaryLabel", "#5C6B7A"),
  tertiaryLabel: semantic("tertiaryLabel", "#8B97A5"),
  separator: semantic("separator", "#D5DCE6"),
  systemBackground: semantic("systemBackground", "#F4F6FB"),
  groupedBackground: semantic("systemGroupedBackground", "#EEF2F8"),
  secondaryBackground: semantic("secondarySystemGroupedBackground", "#FFFFFF"),
  systemBlue: semantic("systemBlue", "#2F6FED"),
  systemGreen: semantic("systemGreen", "#14804A"),
  systemRed: semantic("systemRed", "#C63A3A"),
  systemOrange: semantic("systemOrange", "#C47B17"),
  onTint: "#FFFFFF",
};

const brand = {
  light: {
    canvas: "#EEF2F8",
    card: "#FFFFFF",
    tint: "#E4EDFF",
    accent: "#2F6FED",
    ink: "#1B2430",
    mute: "#5C6B7A",
    approve: "#14804A",
    deny: "#C63A3A",
    warn: "#C47B17",
  },
  dark: {
    canvas: "#121826",
    card: "#1C2433",
    tint: "#1E2A44",
    accent: "#6B9CFF",
    ink: "#F4F6FB",
    mute: "#9AA8B5",
    approve: "#3DDC84",
    deny: "#F07171",
    warn: "#F0B429",
  },
} as const;

export function brandColors(scheme: "light" | "dark" | null | undefined) {
  return brand[scheme === "dark" ? "dark" : "light"];
}
