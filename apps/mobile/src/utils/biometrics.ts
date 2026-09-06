import * as LocalAuthentication from "expo-local-authentication";

export async function hasBiometrics(): Promise<boolean> {
  return (
    (await LocalAuthentication.hasHardwareAsync()) &&
    (await LocalAuthentication.isEnrolledAsync())
  );
}

export async function biometricLabel(): Promise<string> {
  const types = await LocalAuthentication.supportedAuthenticationTypesAsync();
  if (
    types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)
  ) {
    return "Face ID";
  }
  if (types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)) {
    return process.env.EXPO_OS === "ios" ? "Touch ID" : "Fingerprint";
  }
  return "Biometrics";
}

export async function authenticate(promptMessage: string): Promise<boolean> {
  if (!(await hasBiometrics())) return false;
  const result = await LocalAuthentication.authenticateAsync({
    promptMessage,
    cancelLabel: "Cancel",
    disableDeviceFallback: true,
  });
  return result.success;
}
