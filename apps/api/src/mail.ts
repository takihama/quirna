import { config } from "./config";

export async function sendOtpEmail(input: {
  to: string;
  code: string;
}): Promise<void> {
  await sendMail({
    to: input.to,
    subject: "Your Checkpoint sign-in code",
    text: [
      "Your sign-in code:",
      "",
      input.code,
      "",
      "It expires in 10 minutes. If you did not request this, ignore this email.",
    ].join("\n"),
  });
}

export async function sendEnrollEmail(input: {
  to: string;
  link: string;
}): Promise<void> {
  await sendMail({
    to: input.to,
    subject: "Open Checkpoint",
    text: [
      "Open this link on your phone to join Checkpoint:",
      "",
      input.link,
    ].join("\n"),
  });
}

async function sendMail(input: {
  to: string;
  subject: string;
  text: string;
}): Promise<void> {
  const apiKey = config.resendApiKey;
  const from = config.inviteFrom;
  if (!apiKey) {
    throw new Error("RESEND_API_KEY is missing");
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
      subject: input.subject,
      text: input.text,
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    if (res.status === 403) {
      throw new Error(
        `email failed: 403. From must use your verified domain (set CHECKPOINT_INVITE_FROM, e.g. Checkpoint <otp@dbboardly.com>). ${body}`,
      );
    }
    throw new Error(`email failed: ${res.status} ${body}`);
  }
}
