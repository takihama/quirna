import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AppState } from "react-native";
import { api, setUnauthorizedHandler } from "./api";
import { auth } from "./auth";
import { pin } from "./pin";

/**
 * Why the Sign in screen is up, when it is not simply a phone that never
 * signed in. Both end the local session, and both are worth saying out loud:
 * an approver who is asked for an emailed code out of nowhere should at least
 * learn which of the two happened.
 */
export type SignInNotice = "expired" | "unreadable";

type AuthValue = {
  ready: boolean;
  signedIn: boolean;
  pinSet: boolean;
  unlocked: boolean;
  notice: SignInNotice | null;
  signIn: () => Promise<{ pinSet: boolean }>;
  unlock: () => void;
  lock: () => void;
  completePinSetup: (code: string) => Promise<void>;
  changePin: (current: string, next: string) => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthValue | null>(null);

type Stored =
  | { state: "signed-out" }
  | { state: "signed-in"; pinSet: boolean }
  | { state: "unreadable" };

/**
 * What this phone holds. "unreadable" is deliberately its own answer: the
 * secure store can fail to hand back a token that is still there (a read taken
 * while the phone was locked, a keystore key the OS replaced), and treating
 * that as "never signed in" is what made the app ask for the emailed code
 * again after a few hours.
 */
async function readStored(): Promise<Stored> {
  const read = await auth.readToken();
  if (!read.ok) return { state: "unreadable" };
  if (!read.value) return { state: "signed-out" };
  return { state: "signed-in", pinSet: await pin.hasPin() };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [pinSet, setPinSet] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [notice, setNotice] = useState<SignInNotice | null>(null);
  const queryClient = useQueryClient();

  // The handlers below run from a listener and from the API client, outside
  // React's render, so they read the live value here instead of a closed-over one.
  const signedInRef = useRef(false);
  signedInRef.current = signedIn;

  /** Apply what the store says. Never leaves `ready` false: a phone that cannot
   * be read still has to reach a screen, and a hung splash is worse than Sign in. */
  const load = useCallback(async (): Promise<Stored> => {
    const stored = await readStored();
    setSignedIn(stored.state === "signed-in");
    setPinSet(stored.state === "signed-in" && stored.pinSet);
    setUnlocked(false);
    if (stored.state === "unreadable") setNotice("unreadable");
    return stored;
  }, []);

  useEffect(() => {
    void (async () => {
      const stored = await load();
      setReady(true);
      // Entries written by a build older than secure-store.ts are sealed under
      // the old accessibility level; re-seal them now so the fix reaches this
      // install without a new sign-in.
      if (stored.state === "signed-in") await auth.reseal().catch(() => undefined);
    })();
  }, [load]);

  /** End the local session: the token, the passcode and every cached answer
   * fetched with them. `notice` says why, for the Sign in screen. */
  const forget = useCallback(
    async (reason: SignInNotice | null) => {
      await auth.clear().catch(() => undefined);
      setSignedIn(false);
      setPinSet(false);
      setUnlocked(false);
      setNotice(reason);
      queryClient.clear();
    },
    [queryClient],
  );

  useEffect(() => {
    setUnauthorizedHandler(() => {
      // The server has no such session any more. The passcode on this phone
      // unlocks nothing, so stop pretending to be signed in — and only once:
      // the inbox polls every few seconds and every poll would land here.
      if (!signedInRef.current) return;
      signedInRef.current = false;
      void forget("expired").then(() => router.replace("/login"));
    });
    return () => setUnauthorizedHandler(null);
  }, [forget]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      // Locking on background is the whole point of the lock screen.
      if (state === "background") {
        setUnlocked(false);
        return;
      }
      // Coming back to the foreground is the moment a read that failed while
      // the phone was locked can succeed. Without this retry the app stays on
      // Sign in for the rest of the process, token or no token.
      if (state === "active" && !signedInRef.current) {
        void (async () => {
          const stored = await readStored();
          if (stored.state !== "signed-in") return;
          setSignedIn(true);
          setPinSet(stored.pinSet);
          setUnlocked(false);
          setNotice(null);
        })();
      }
    });
    return () => sub.remove();
  }, []);

  const value = useMemo<AuthValue>(
    () => ({
      ready,
      signedIn,
      pinSet,
      unlocked,
      notice,
      signIn: async () => {
        const hasPin = await pin.hasPin();
        setPinSet(hasPin);
        setSignedIn(true);
        setUnlocked(true);
        setNotice(null);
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
        // Leaving on purpose: claim the sign-out before asking the server, so a
        // token the server already rejects does not land on the Sign in screen
        // as "your session ended".
        signedInRef.current = false;
        // Best effort: revoke the server session so pushes stop for this device.
        await api.signOut().catch(() => undefined);
        await forget(null);
      },
    }),
    [ready, signedIn, pinSet, unlocked, notice, forget],
  );

  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth(): AuthValue {
  const value = use(AuthContext);
  if (!value) throw new Error("AuthProvider missing");
  return value;
}
