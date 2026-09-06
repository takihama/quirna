import { Redirect } from "expo-router";
import type { Href } from "expo-router";
import { LoginScreen } from "@/screens/login";
import { useAuth } from "@/utils/auth-context";

export default function LoginRoute() {
  const { signedIn, pinSet } = useAuth();
  if (signedIn && !pinSet) return <Redirect href={"/setup-pin" as Href} />;
  if (signedIn) return <Redirect href="/" />;
  return <LoginScreen />;
}
