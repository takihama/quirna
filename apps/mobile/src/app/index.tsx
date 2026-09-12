import type { Href } from "expo-router";
import { Redirect } from "expo-router";
import { useAuth } from "@/utils/auth-context";

export default function Index() {
  const { signedIn, pinSet } = useAuth();
  if (!signedIn) return <Redirect href="/login" />;
  if (!pinSet) return <Redirect href={"/setup-pin" as Href} />;
  return <Redirect href="/(app)" />;
}
