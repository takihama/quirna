import { Redirect } from "expo-router";
import { ChangePinScreen } from "@/screens/change-pin";
import { useAuth } from "@/utils/auth-context";

export default function ChangePinRoute() {
  const { signedIn } = useAuth();
  if (!signedIn) return <Redirect href="/login" />;
  return <ChangePinScreen />;
}
