import { addMember, createGroup, createOrg, setDefaultPolicy } from "./admin";
import { createInvite, deliverOtp, mintApiKey } from "./auth";
import { db, type UserRow } from "./db";
import { nowIso } from "./ids";

export const SIGNUP_OTP_ORG = "";

export function rememberSignup(email: string, orgName: string): void {
  db.query(
    `INSERT INTO pending_signups (email, org_name, created_at)
     VALUES (?, ?, ?)
     ON CONFLICT(email) DO UPDATE SET
       org_name = excluded.org_name,
       created_at = excluded.created_at`,
  ).run(email, orgName.trim(), nowIso());
}

export function takeSignup(email: string): string | null {
  const row = db
    .query(`SELECT org_name FROM pending_signups WHERE email = ?`)
    .get(email) as { org_name: string } | undefined;
  if (!row) return null;
  db.query(`DELETE FROM pending_signups WHERE email = ?`).run(email);
  return row.org_name;
}

export function completeSignup(
  email: string,
  orgName: string,
  name?: string,
): { user: UserRow; apiKey: string } {
  const org = createOrg(orgName.trim());
  const group = createGroup(org.id, "default");
  setDefaultPolicy(org.id, group.id, 1, false, 14400);
  const { userId } = createInvite(org.id, email, { role: "admin", name });
  addMember(group.id, userId);
  const user = db
    .query(
      `SELECT id, org_id, email, name, role, created_at FROM users WHERE id = ?`,
    )
    .get(userId) as UserRow;
  return { user, apiKey: mintApiKey(org.id, "default") };
}

export async function requestSignup(
  email: string,
  orgName: string,
): Promise<
  | { ok: true; code_sent: true; mailed?: boolean; dev_otp?: string }
  | { error: string; status: number }
> {
  const name = orgName.trim();
  if (!name) return { error: "organization name is required", status: 400 };
  rememberSignup(email, name);
  try {
    const delivered = await deliverOtp(SIGNUP_OTP_ORG, email);
    return { ok: true, code_sent: true, ...delivered };
  } catch (err) {
    const status = (err as { status?: number }).status ?? 503;
    const message = err instanceof Error ? err.message : "failed to send otp";
    return { error: message, status };
  }
}
