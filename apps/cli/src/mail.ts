import { config } from "./config";

export async function sendInviteEmail(input: {
  to: string;
  token: string;
}): Promise<void> {
  const apiKey = config.resendApiKey;
  const from = config.inviteFrom;
  if (!apiKey) {
    throw new Error(
      "RESEND_API_KEY is missing. Invite token is printed above. Set CHECKPOINT_INVITE_FROM to your domain (invite@yourdomain.com) and RESEND_API_KEY to send mail.",
    );
  }

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [input.to],
      subject: "Your Checkpoint invite",
      text: [
        "Open Expo Go, sign in with this email, and paste this invite token:",
        "",
        input.token,
        "",
        "Face ID is only asked when you approve or deny a request.",
      ].join("\n"),
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`invite email failed: ${res.status} ${body}`);
  }
}
