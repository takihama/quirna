import { Redirect } from "expo-router";
import { SetupPinScreen } from "@/screens/setup-pin";
import { useAuth } from "@/utils/auth-context";

export default function SetupPinRoute() {
  const { signedIn, pinSet } = useAuth();
  if (!signedIn) return <Redirect href="/login" />;
  if (pinSet) return <Redirect href="/" />;
  return <SetupPinScreen />;
}
