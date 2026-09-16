/* Google Identity Services, kept to the two calls it takes to show the
   button and receive a credential (ADR-0003). Knows nothing about the
   console's state: the caller passes in what to do with the credential. */

import { GOOGLE_CLIENT_ID } from "./config.js";

export function initGoogleSignIn(onCredential) {
  if (!GOOGLE_CLIENT_ID || !window.google?.accounts?.id) return;
  window.google.accounts.id.initialize({
    client_id: GOOGLE_CLIENT_ID,
    callback: (response) => void onCredential(response.credential),
  });
}

export function renderGoogleButton() {
  if (!GOOGLE_CLIENT_ID || !window.google?.accounts?.id) return;
  const el = document.getElementById("google-btn");
  if (!el) return;
  el.innerHTML = "";
  window.google.accounts.id.renderButton(el, {
    theme: document.documentElement.dataset.theme === "dark" ? "filled_black" : "outline",
    size: "large",
    text: "continue_with",
    width: 356,
  });
}
