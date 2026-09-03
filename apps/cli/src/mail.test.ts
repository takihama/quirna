import { expect, test } from "bun:test";
import { sendInviteEmail } from "./mail";

test("sendInviteEmail fails closed without an API key", async () => {
  const previous = process.env.RESEND_API_KEY;
  delete process.env.RESEND_API_KEY;
  try {
    await expect(
      sendInviteEmail({ to: "bob@amigo.com", token: "abc" }),
    ).rejects.toThrow("RESEND_API_KEY");
  } finally {
    if (previous !== undefined) process.env.RESEND_API_KEY = previous;
  }
});
