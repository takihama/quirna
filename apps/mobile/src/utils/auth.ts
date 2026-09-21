import { pin } from "./pin";
import { deleteSecure, readSecure, reseal, type SecureRead, writeSecure } from "./secure-store";

const TOKEN_KEY = "quirna_session";
const EMAIL_KEY = "quirna_email";

export const auth = {
  /**
   * The token, or null when this phone has none *or* could not be read. Every
   * caller on the request path wants exactly this: no token means no
   * `authorization` header. Deciding whether the User is signed in is a
   * different question — use `readToken`.
   */
  getToken: async () => {
    const read = await readSecure(TOKEN_KEY);
    return read.ok ? read.value : null;
  },
  /** The read itself, for the one caller that must tell "none" from "could not". */
  readToken: (): Promise<SecureRead> => readSecure(TOKEN_KEY),
  setToken: (token: string) => writeSecure(TOKEN_KEY, token),
  getEmail: async () => {
    const read = await readSecure(EMAIL_KEY);
    return read.ok ? read.value : null;
  },
  setEmail: (email: string) => writeSecure(EMAIL_KEY, email),
  /** Re-seal everything this install already holds — see `reseal`. */
  reseal: () => reseal([TOKEN_KEY, EMAIL_KEY, ...pin.keys]),
  clear: async () => {
    await deleteSecure(TOKEN_KEY);
    await deleteSecure(EMAIL_KEY);
    await pin.clear();
  },
};
