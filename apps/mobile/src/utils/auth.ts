import * as SecureStore from "expo-secure-store";
import { pin } from "./pin";

const TOKEN_KEY = "checkpoint_session";
const EMAIL_KEY = "checkpoint_email";

export const auth = {
  getToken: () => SecureStore.getItemAsync(TOKEN_KEY),
  setToken: (token: string) => SecureStore.setItemAsync(TOKEN_KEY, token),
  getEmail: () => SecureStore.getItemAsync(EMAIL_KEY),
  setEmail: (email: string) => SecureStore.setItemAsync(EMAIL_KEY, email),
  clear: async () => {
    await SecureStore.deleteItemAsync(TOKEN_KEY);
    await SecureStore.deleteItemAsync(EMAIL_KEY);
    await pin.clear();
  },
};
