import { afterEach, expect, test } from "bun:test";
import { type Jwks, QuirnaError, verifyExport } from "@quirna/sdk";
import type { ExportManifest, UserRole } from "@quirna/shared";
import { addMember, createGroup, createOrg, setDefaultPolicy } from "./admin";
import { handle } from "./app";
import { applyDecision, createApproval } from "./approvals";
import { createInvite } from "./auth";
import type { UserRow } from "./db";
import { canonicalJson } from "./decision-records";
import { parseExportRange } from "./evidence-export";
import { setOrgPlan } from "./plans";
import { resetDb } from "./test-support";

afterEach(() => {
  resetDb();
});

async function session(orgId: string, email: string, role: UserRole) {
  createInvite(orgId, email, { role });
  process.env.QUIRNA_DEV_OTP = "1";
  const requested = await handle(
    new Request("http://quirna.test/v1/auth/otp/request", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, org_id: orgId }),
    }),
  );
  const { dev_otp } = (await requested.json()) as { dev_otp: string };
  const verified = await handle(
    new Request("http://quirna.test/v1/auth/otp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, code: dev_otp }),
    }),
  );
  const { token } = (await verified.json()) as { token: string };
  return { authorization: `Bearer ${token}` };
}

function exportUrl(params: Record<string, string> = {}): string {
  const from = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const to = new Date(Date.now() + 60_000).toISOString();
  return `http://quirna.test/v1/dashboard/export?${new URLSearchParams({ from, to, ...params })}`;
}

async function publicJwks(): Promise<Jwks> {
  const res = await handle(new Request("http://quirna.test/v1/.well-known/jwks.json"));
  return (await res.json()) as Jwks;
}

async function failureCode(run: Promise<unknown>): Promise<string | undefined> {
  try {
    await run;
  } catch (err) {
    if (err instanceof QuirnaError) return err.code;
    throw err;
  }
  return undefined;
}

function user(id: string, orgId: string, email: string): UserRow {
  return { id, org_id: orgId, email, role: "approver", created_at: "" };
}

/** An org with one approved (2 of 2), one rejected and one pending request. */
function seed(name: string) {
  const org = createOrg(name);
  const group = createGroup(org.id, "treasury");
  const alice = createInvite(org.id, "alice@export.test");
  const bob = createInvite(org.id, "bob@export.test");
  addMember(group.id, alice.userId);
  addMember(group.id, bob.userId);
  setDefaultPolicy(org.id, group.id, 2, false, 600);
  const make = (ref: string, message = `Refund ${ref}`) => {
    const created = createApproval(org.id, {
      kind: "refund",
      identifiers: { refund_id: ref, amount: "120.00" },
      message,
      requester_id: "support@export.test",
    });
    if ("error" in created) throw new Error(created.error);
    return created.approval.id;
  };
  const approved = make("re_1");
  applyDecision(user(alice.userId, org.id, "alice@export.test"), approved, "approved");
  applyDecision(user(bob.userId, org.id, "bob@export.test"), approved, "approved");
  const rejected = make("re_2", '=HYPERLINK("http://evil")');
  applyDecision(user(bob.userId, org.id, "bob@export.test"), rejected, "rejected");
  make("re_3");
  return { org, approved, rejected };
}

test("a Team export verifies end to end against the public JWKS", async () => {
  const { org, approved } = seed("Team Export");
  setOrgPlan(org.id, { plan: "team" });
  const headers = await session(org.id, "admin@export.test", "admin");

  const res = await handle(new Request(exportUrl(), { headers }));
  expect(res.status).toBe(200);
  expect(res.headers.get("x-quirna-export-signed")).toBe("true");
  expect(res.headers.get("content-disposition")).toContain("attachment");
  const jsonl = await res.text();

  const verified = await verifyExport(jsonl, await publicJwks());
  expect(verified.header.signed).toBe(true);
  expect(verified.manifest.counts).toMatchObject({ approvals: 3, decisions: 3 });
  expect(verified.approvals.map((a) => a.status)).toEqual(["approved", "rejected", "pending"]);
  expect(verified.decisions.filter((d) => d.approval_id === approved)).toHaveLength(2);
  expect(verified.auditEvents.some((e) => e.event === "decided")).toBe(true);
});

test("editing, dropping or re-hashing a line is caught", async () => {
  const { org } = seed("Tamper");
  setOrgPlan(org.id, { plan: "team" });
  const headers = await session(org.id, "admin@tamper.test", "admin");
  const jsonl = await (await handle(new Request(exportUrl(), { headers }))).text();
  const jwks = await publicJwks();
  const lines = jsonl.trimEnd().split("\n");

  // Edit an approval line.
  const edited = jsonl.replace('"amount":"120.00"', '"amount":"12.00"');
  expect(edited).not.toBe(jsonl);
  expect(await failureCode(verifyExport(edited, jwks))).toBe("manifest_mismatch");

  // Drop a line (the rejection).
  const rejectedDecision = lines.findIndex((l) => {
    const parsed = JSON.parse(l);
    return parsed.type === "decision" && JSON.parse(parsed.signed_payload).decision === "rejected";
  });
  expect(rejectedDecision).toBeGreaterThan(0);
  const dropped = `${lines.filter((_, i) => i !== rejectedDecision).join("\n")}\n`;
  expect(dropped).not.toBe(jsonl);
  expect(await failureCode(verifyExport(dropped, jwks))).toBe("manifest_mismatch");

  // Edit a line and recompute the manifest hash, as someone without the key would.
  const body = edited.split("\n").slice(0, -2);
  const bodyText = body.map((l) => `${l}\n`).join("");
  const manifestLine = JSON.parse(lines[lines.length - 1] as string);
  const manifest = JSON.parse(manifestLine.signed_payload) as ExportManifest;
  manifest.sha256 = new Bun.CryptoHasher("sha256").update(bodyText).digest("hex");
  const forged = `${bodyText}${JSON.stringify({ ...manifestLine, signed_payload: canonicalJson(manifest) })}\n`;
  expect(await failureCode(verifyExport(forged, jwks))).toBe("bad_signature");
});

test("Free exports the same record unsigned, and the verifier refuses it", async () => {
  const { org } = seed("Free Export");
  const headers = await session(org.id, "auditor@free.test", "auditor");

  const res = await handle(new Request(exportUrl(), { headers }));
  expect(res.status).toBe(200);
  expect(res.headers.get("x-quirna-export-signed")).toBe("false");
  const jsonl = await res.text();
  const lines = jsonl
    .trimEnd()
    .split("\n")
    .map((l) => JSON.parse(l));
  expect(lines[0]).toMatchObject({ type: "header", signed: false });
  expect(lines.filter((l) => l.type === "decision")).toHaveLength(3);
  for (const line of lines.filter((l) => l.type === "decision" || l.type === "manifest")) {
    expect(line.signature).toBeNull();
    expect(line.kid).toBeNull();
  }
  expect(await failureCode(verifyExport(jsonl, await publicJwks()))).toBe("unsigned_export");
});

test("CSV has one row per approval and defuses spreadsheet formulas", async () => {
  const { org } = seed("Csv");
  const headers = await session(org.id, "admin@csv.test", "admin");
  const res = await handle(new Request(exportUrl({ format: "csv" }), { headers }));
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toContain("text/csv");
  const rows = (await res.text()).trimEnd().split("\r\n");
  expect(rows).toHaveLength(4);
  expect(rows[1]).toContain('"alice@export.test; bob@export.test"');
  expect(rows[2]).toContain(`"'=HYPERLINK(""http://evil"")"`);
});

test("only admins and auditors export, within range and rate limits", async () => {
  const org = createOrg("Limits");
  const approver = await session(org.id, "approver@limits.test", "approver");
  expect((await handle(new Request(exportUrl(), { headers: approver }))).status).toBe(403);

  const admin = await session(org.id, "admin@limits.test", "admin");
  const tooLong = await handle(
    new Request("http://quirna.test/v1/dashboard/export?from=2025-01-01&to=2026-06-01", {
      headers: admin,
    }),
  );
  expect(tooLong.status).toBe(400);
  expect((await handle(new Request(exportUrl({ format: "pdf" }), { headers: admin }))).status).toBe(
    400,
  );

  const statuses: number[] = [];
  for (let i = 0; i < 11; i += 1) {
    statuses.push((await handle(new Request(exportUrl(), { headers: admin }))).status);
  }
  expect(statuses.slice(0, 10).every((s) => s === 200)).toBe(true);
  expect(statuses[10]).toBe(429);
});

test("range parsing: bare dates cover whole days, capped at 366", () => {
  expect(parseExportRange("2026-01-01", "2026-12-31")).toEqual({
    from: "2026-01-01T00:00:00.000Z",
    to: "2027-01-01T00:00:00.000Z",
  });
  expect(parseExportRange("2024-01-01", "2024-12-31")).toHaveProperty("from");
  expect(parseExportRange("2026-01-01", "2027-01-02")).toHaveProperty("error");
  expect(parseExportRange("2026-02-01", "2026-01-01")).toHaveProperty("error");
  const defaulted = parseExportRange(null, null, new Date("2026-09-13T00:00:00.000Z"));
  expect(defaulted).toEqual({ from: "2026-08-14T00:00:00.000Z", to: "2026-09-13T00:00:00.000Z" });
});
