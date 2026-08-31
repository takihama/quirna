import { Redirect } from "expo-router";
import { useAuth } from "@/utils/auth-context";

export default function Index() {
  const { signedIn } = useAuth();
  return <Redirect href={signedIn ? "/(app)" : "/login"} />;
}
