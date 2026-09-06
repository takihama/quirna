import {
  createContext,
  use,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { AppState } from "react-native";
import { api } from "./api";
import { auth } from "./auth";
import { pin } from "./pin";

type AuthValue = {
  ready: boolean;
  signedIn: boolean;
  pinSet: boolean;
  unlocked: boolean;
  signIn: () => Promise<{ pinSet: boolean }>;
  unlock: () => void;
  lock: () => void;
  completePinSetup: (code: string) => Promise<void>;
  changePin: (current: string, next: string) => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [pinSet, setPinSet] = useState(false);
  const [unlocked, setUnlocked] = useState(false);

  useEffect(() => {
    void (async () => {
      const token = await auth.getToken();
      const hasPin = await pin.hasPin();
      setSignedIn(Boolean(token));
      setPinSet(hasPin);
      setUnlocked(false);
      setReady(true);
    })();
  }, []);

  useEffect(() => {
    if (!signedIn || !pinSet) return;
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "background") setUnlocked(false);
    });
    return () => sub.remove();
  }, [signedIn, pinSet]);

  const value = useMemo<AuthValue>(
    () => ({
      ready,
      signedIn,
      pinSet,
      unlocked,
      signIn: async () => {
        const hasPin = await pin.hasPin();
        setPinSet(hasPin);
        setSignedIn(true);
        setUnlocked(true);
        return { pinSet: hasPin };
      },
      unlock: () => setUnlocked(true),
      lock: () => setUnlocked(false),
      completePinSetup: async (code: string) => {
        await pin.set(code);
        setPinSet(true);
        setUnlocked(true);
      },
      changePin: async (current: string, next: string) => {
        if (!(await pin.verify(current))) {
          throw new Error("Wrong passcode");
        }
        await pin.set(next);
      },
      signOut: async () => {
        // Best effort: revoke the server session so pushes stop for this device.
        await api.signOut().catch(() => undefined);
        await auth.clear();
        setSignedIn(false);
        setPinSet(false);
        setUnlocked(false);
      },
    }),
    [ready, signedIn, pinSet, unlocked],
  );

  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth(): AuthValue {
  const value = use(AuthContext);
  if (!value) throw new Error("AuthProvider missing");
  return value;
}
