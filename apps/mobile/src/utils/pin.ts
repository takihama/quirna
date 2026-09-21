import * as Crypto from "expo-crypto";
import { deleteSecure, readSecure, writeSecure } from "./secure-store";

const HASH_KEY = "quirna_pin_hash";
const SALT_KEY = "quirna_pin_salt";

async function digest(value: string): Promise<string> {
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, value);
}

async function hashPin(code: string, salt: string): Promise<string> {
  return digest(`${salt}:${code}`);
}

export const pin = {
  /** The keys this module owns, so `auth.reseal` can cover them too. */
  keys: [HASH_KEY, SALT_KEY] as const,

  /**
   * Whether a passcode is set on this phone. A read that could not happen
   * answers false, same as no passcode: the caller is about to send the User
   * through passcode setup, which overwrites either way. What must never be
   * decided from a failed read is whether they are signed in — that is
   * `auth.readToken`.
   */
  hasPin: async () => {
    const read = await readSecure(HASH_KEY);
    return read.ok && Boolean(read.value);
  },

  set: async (code: string) => {
    const bytes = await Crypto.getRandomBytesAsync(16);
    const salt = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    await writeSecure(SALT_KEY, salt);
    await writeSecure(HASH_KEY, await hashPin(code, salt));
  },

  verify: async (code: string) => {
    const salt = await readSecure(SALT_KEY);
    const expected = await readSecure(HASH_KEY);
    if (!salt.ok || !expected.ok || !salt.value || !expected.value) return false;
    return (await hashPin(code, salt.value)) === expected.value;
  },

  clear: async () => {
    await deleteSecure(HASH_KEY);
    await deleteSecure(SALT_KEY);
  },
};
