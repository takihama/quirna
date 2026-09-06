import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";

const HASH_KEY = "checkpoint_pin_hash";
const SALT_KEY = "checkpoint_pin_salt";

async function digest(value: string): Promise<string> {
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, value);
}

async function hashPin(code: string, salt: string): Promise<string> {
  return digest(`${salt}:${code}`);
}

export const pin = {
  hasPin: async () => Boolean(await SecureStore.getItemAsync(HASH_KEY)),

  set: async (code: string) => {
    const bytes = await Crypto.getRandomBytesAsync(16);
    const salt = [...bytes]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    await SecureStore.setItemAsync(SALT_KEY, salt);
    await SecureStore.setItemAsync(HASH_KEY, await hashPin(code, salt));
  },

  verify: async (code: string) => {
    const salt = await SecureStore.getItemAsync(SALT_KEY);
    const expected = await SecureStore.getItemAsync(HASH_KEY);
    if (!salt || !expected) return false;
    return (await hashPin(code, salt)) === expected;
  },

  clear: async () => {
    await SecureStore.deleteItemAsync(HASH_KEY);
    await SecureStore.deleteItemAsync(SALT_KEY);
  },
};
