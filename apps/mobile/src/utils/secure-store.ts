import * as SecureStore from "expo-secure-store";

/**
 * The one door to the device's secure storage. Everything the app keeps on the
 * phone — session token, email, passcode hash and salt — goes through here so
 * the four keys cannot drift apart on how they are stored or on what a failed
 * read means.
 *
 * `AFTER_FIRST_UNLOCK` instead of expo-secure-store's default
 * `WHEN_UNLOCKED`: with the default, any read taken while the phone is locked
 * comes back empty on iOS, and the app cannot tell that from "this phone never
 * signed in" — so it would show Sign in to someone whose session is sitting
 * right there. The entry is still unreadable until the phone has been unlocked
 * once since boot, which is the protection we actually want.
 */
const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
};

/**
 * A read either happened (`value`, null when nothing is stored) or could not
 * happen at all. The difference is the whole point of this module:
 * `getItemAsync` answers null both for "never stored" and for "the keystore
 * key behind it is gone" (Android deletes the entry and logs a warning we
 * cannot see from JS), and throws for anything else. Collapsing all of that
 * into "not signed in" is how a phone that was signed in ends up asking for
 * the emailed code again.
 */
export type SecureRead = { ok: true; value: string | null } | { ok: false; error: unknown };

export async function readSecure(key: string): Promise<SecureRead> {
  try {
    return { ok: true, value: await SecureStore.getItemAsync(key, OPTIONS) };
  } catch (error) {
    return { ok: false, error };
  }
}

export function writeSecure(key: string, value: string): Promise<void> {
  return SecureStore.setItemAsync(key, value, OPTIONS);
}

export function deleteSecure(key: string): Promise<void> {
  return SecureStore.deleteItemAsync(key, OPTIONS);
}

/**
 * Store what is already stored, so an entry written by an older build under
 * the old accessibility level is re-sealed under this one. Without it the fix
 * above would only reach a phone that signs out and in again. Best effort: a
 * phone that cannot read the value has nothing to re-seal.
 */
export async function reseal(keys: readonly string[]): Promise<void> {
  for (const key of keys) {
    const read = await readSecure(key);
    if (read.ok && read.value !== null) await writeSecure(key, read.value).catch(() => undefined);
  }
}
