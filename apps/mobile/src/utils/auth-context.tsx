import { createContext, use, useEffect, useState, type ReactNode } from "react";
import { auth } from "./auth";

type AuthValue = {
  ready: boolean;
  signedIn: boolean;
  signIn: () => void;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    void auth.getToken().then((token) => {
      setSignedIn(Boolean(token));
      setReady(true);
    });
  }, []);

  const value: AuthValue = {
    ready,
    signedIn,
    signIn: () => setSignedIn(true),
    signOut: async () => {
      await auth.clear();
      setSignedIn(false);
    },
  };

  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth(): AuthValue {
  const value = use(AuthContext);
  if (!value) throw new Error("AuthProvider missing");
  return value;
}
