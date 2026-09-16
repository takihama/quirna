/* One in-flight write at a time, with whatever failed shown as a toast.
   Every action that talks to the API goes through this. */

import { store } from "./store.js";
import { flash } from "./toast.js";

export async function withBusy(fn) {
  if (store.busy) return;
  store.busy = true;
  try {
    await fn();
  } catch (err) {
    flash(err instanceof Error ? err.message : "Something went wrong", "error");
  } finally {
    store.busy = false;
  }
}
