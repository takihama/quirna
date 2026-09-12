import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { config } from "./config";

const API = config.apiUrl;
const ADMIN = config.adminToken;

function upsertDotenv(updates: Record<string, string>): void {
  const path = resolve(process.cwd(), ".env");
  let text = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (text.length > 0 && !text.endsWith("\n")) text += "\n";
  for (const [key, value] of Object.entries(updates)) {
    const line = `${key}=${value}`;
    const re = new RegExp(`^${key}=.*$`, "m");
    if (re.test(text)) text = text.replace(re, line);
    else text += `${line}\n`;
  }
  writeFileSync(path, text);
}

type Json = Record<string, unknown>;

async function admin(path: string, body?: Json, method = "POST"): Promise<Json> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${ADMIN}`,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = (await res.json()) as Json;
  if (!res.ok) {
    throw new Error((data.error as string) ?? `${res.status} ${path}`);
  }
  return data;
}

async function createApproval(apiUrl: string, apiKey: string, body: Json): Promise<void> {
  const res = await fetch(`${apiUrl}/v1/approvals`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as Json;
  if (!res.ok) {
    throw new Error((data.error as string) ?? `${res.status} /v1/approvals`);
  }
}

function arg(name: string, fallback?: string): string {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1]!;
  if (fallback !== undefined) return fallback;
  throw new Error(`missing --${name}`);
}

function flag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

const command = process.argv[2] ?? "help";

if (command === "help" || command === "--help") {
  console.log(`quirna cli

  seed --name <org>
  invite --org <id> --email <email>
  group create --org <id> --name <name>
  group add --group <id> --user <id>
  policy default --org <id> --group <id> [--required 1] [--timeout 14400] [--tier routine] [--requester-can-approve]
  policy kind --org <id> --kind refund --group <id> [--name "Refunds"] [--required 1] [--timeout 14400] [--tier routine|elevated|critical] [--requester-can-approve]
  allowlist add --org <id> --prefix <url>
  apikey mint --org <id> --name payments
  users --org <id>
  bootstrap
`);
  process.exit(0);
}

if (command === "seed") {
  console.log(await admin("/v1/admin/orgs", { name: arg("name") }));
} else if (command === "invite") {
  const email = arg("email");
  const result = (await admin("/v1/admin/invites", {
    org_id: arg("org"),
    email,
  })) as { userId: string; mailed?: boolean; dev_otp?: string };
  console.log(result);
  if (result.dev_otp) {
    console.error(`OTP for ${email}: ${result.dev_otp} (also printed by the API)`);
  } else if (result.mailed) {
    console.error("OTP email sent");
  }
} else if (command === "group" && process.argv[3] === "create") {
  console.log(await admin("/v1/admin/groups", { org_id: arg("org"), name: arg("name") }));
} else if (command === "group" && process.argv[3] === "add") {
  console.log(
    await admin("/v1/admin/groups/members", {
      group_id: arg("group"),
      user_id: arg("user"),
    }),
  );
} else if (command === "policy" && process.argv[3] === "default") {
  console.log(
    await admin("/v1/admin/policies/default", {
      org_id: arg("org"),
      group_id: arg("group"),
      required_approvals: Number(arg("required", "1")),
      timeout_seconds: Number(arg("timeout", "14400")),
      tier: arg("tier", "routine"),
      requester_can_approve: flag("requester-can-approve"),
    }),
  );
} else if (command === "policy" && process.argv[3] === "kind") {
  console.log(
    await admin("/v1/admin/policies/kind", {
      org_id: arg("org"),
      kind: arg("kind"),
      name: arg("name", ""),
      group_id: arg("group"),
      required_approvals: Number(arg("required", "1")),
      timeout_seconds: Number(arg("timeout", "14400")),
      tier: arg("tier", "routine"),
      requester_can_approve: flag("requester-can-approve"),
    }),
  );
} else if (command === "allowlist" && process.argv[3] === "add") {
  console.log(
    await admin("/v1/admin/allowlist", {
      org_id: arg("org"),
      url_prefix: arg("prefix"),
    }),
  );
} else if (command === "apikey" && process.argv[3] === "mint") {
  console.log(
    await admin("/v1/admin/api-keys", {
      org_id: arg("org"),
      name: arg("name", "default"),
    }),
  );
} else if (command === "users") {
  console.log(await admin(`/v1/admin/users?org_id=${arg("org")}`, undefined, "GET"));
} else if (command === "bootstrap") {
  // Mirrors the Claude Design canvas ("Quirna Desktop.dc.html") so the
  // console can be reviewed against the design with real data. Alice and Bob
  // are the two people you can sign in as; the others are set dressing.
  const listed = (await admin(
    `/v1/admin/orgs?name=${encodeURIComponent(config.orgName)}`,
    undefined,
    "GET",
  )) as {
    orgs?: { id: string; name: string }[];
  };
  const org =
    listed.orgs?.[0] ??
    ((await admin("/v1/admin/orgs", { name: config.orgName })) as {
      id: string;
      name: string;
    });
  // The canvas org has four approvers and seven policies — a Team-plan
  // shape — so put it on Team, or the Console would show it over every limit.
  await admin("/v1/admin/orgs/plan", { org_id: org.id, plan: "team", plan_status: "active" });

  const group = async (name: string, purpose: string) =>
    (await admin("/v1/admin/groups", { org_id: org.id, name, purpose })) as { id: string };
  const treasury = await group("Treasury Admins", "Signs treasury movements");
  const platform = await group("Platform Admins", "Infrastructure and signing keys");
  const security = await group("Security Leads", "Second approver on exposure changes");
  const data = await group("Data Owners", "Owns customer datasets");

  const person = async (email: string, name: string, role: string) =>
    (await admin("/v1/admin/invites", { org_id: org.id, email, name, role, bootstrap: true })) as {
      userId: string;
    };
  const alice = await person(config.aliceEmail, "Alice Nakamura", "admin");
  const bob = await person(config.bobEmail, "Bob Reyes", "approver");
  const marcus = await person(`marcus@${config.mailDomain}`, "Marcus Vogel", "approver");
  const dana = await person(`dana@${config.mailDomain}`, "Dana Osei", "approver");
  await person(`leo@${config.mailDomain}`, "Leo Whitaker", "viewer");

  const memberships: [string, string][] = [
    [treasury.id, alice.userId],
    [platform.id, alice.userId],
    [treasury.id, bob.userId],
    [security.id, bob.userId],
    [data.id, bob.userId],
    [security.id, marcus.userId],
    [platform.id, marcus.userId],
    [data.id, dana.userId],
  ];
  for (const [group_id, user_id] of memberships) {
    await admin("/v1/admin/groups/members", { group_id, user_id });
  }

  await admin("/v1/admin/policies/default", {
    org_id: org.id,
    group_id: treasury.id,
    required_approvals: 1,
    timeout_seconds: 14400,
    tier: "routine",
    requester_can_approve: false,
  });

  // Policies as drawn on the canvas, plus the kinds `bun run example:seed` uses.
  const policies: Json[] = [
    {
      kind: "treasury.withdraw",
      name: "Large Withdrawal",
      tier: "critical",
      environment: "Production",
      timeout_seconds: 45 * 60,
      condition_subject: "amount",
      condition_op: "gt",
      condition_value: "100,000 USDC",
      paths: [
        [
          { group_id: treasury.id, n: 1 },
          { group_id: security.id, n: 1 },
        ],
        [{ group_id: treasury.id, n: 2 }],
      ],
    },
    {
      kind: "network.allowlist_disable",
      name: "Network Exposure",
      tier: "critical",
      environment: "Production",
      timeout_seconds: 30 * 60,
      condition_subject: "exposure",
      condition_op: "is",
      condition_value: "public",
      paths: [
        [
          { group_id: platform.id, n: 1 },
          { group_id: security.id, n: 1 },
        ],
      ],
    },
    {
      kind: "iam.grant_temporary",
      name: "Customer Data Access",
      tier: "elevated",
      environment: "Production",
      timeout_seconds: 2 * 3600,
      condition_subject: "scope",
      condition_op: "in",
      condition_value: "customers, pii",
      paths: [[{ group_id: data.id, n: 1 }], [{ group_id: security.id, n: 1 }]],
    },
    {
      kind: "keys.rotate",
      name: "Key Rotation",
      tier: "routine",
      environment: "Staging",
      timeout_seconds: 0,
      paths: [[{ group_id: platform.id, n: 1 }]],
    },
    {
      kind: "comms.bulk_send",
      name: "Bulk Communication",
      tier: "elevated",
      environment: "",
      timeout_seconds: 90 * 60,
      paths: [[{ group_id: treasury.id, n: 1 }]],
    },
    {
      kind: "refund",
      name: "Refunds",
      tier: "elevated",
      environment: "",
      timeout_seconds: 4 * 3600,
      paths: [[{ group_id: treasury.id, n: 1 }]],
    },
  ];
  for (const policy of policies) {
    await admin("/v1/admin/policies/kind", {
      org_id: org.id,
      requester_can_approve: false,
      ...policy,
    });
  }
  await admin("/v1/admin/allowlist", {
    org_id: org.id,
    url_prefix: config.demoCallbackPrefix,
  });

  // Systems: the four on the canvas (each limited to its action) plus an
  // unrestricted local SDK key that `.env` and `example:seed` use.
  const system = async (name: string, identifier: string, environment: string, kinds: string[]) =>
    (await admin("/v1/admin/api-keys", {
      org_id: org.id,
      name,
      identifier,
      environment,
      kinds,
    })) as {
      token: string;
    };
  await system("Treasury Agent", `treasury-agent@${config.mailDomain}`, "Production", [
    "treasury.withdraw",
  ]);
  await system("Support Copilot", `support-copilot@${config.mailDomain}`, "Production", [
    "iam.grant_temporary",
  ]);
  await system("Platform Agent", `platform-agent@${config.mailDomain}`, "Production", [
    "network.allowlist_disable",
  ]);
  await system("Platform CI", `platform-ci@${config.mailDomain}`, "Staging", ["keys.rotate"]);
  const key = await system("Local SDK", `sdk@${config.mailDomain}`, "", []);

  upsertDotenv({
    QUIRNA_API_KEY: key.token,
    QUIRNA_ORG_ID: org.id,
  });

  // A durable kind (~10 year timeout) so bootstrap always leaves a couple of
  // requests sitting in Pending, no matter how long ago you last ran this.
  await admin("/v1/admin/policies/kind", {
    org_id: org.id,
    kind: "sandbox.pending",
    name: "Sandbox",
    group_id: treasury.id,
    required_approvals: 1,
    timeout_seconds: 10 * 365 * 24 * 3600,
    tier: "routine",
    requester_can_approve: false,
  });
  await createApproval(API, key.token, {
    kind: "sandbox.pending",
    message: "Restart payments worker",
    requester_id: `sandbox-agent@${config.mailDomain}`,
    requester_name: "Sandbox Agent",
    environment: "Staging",
    identifiers: { host: "payments-worker-3", reason: "manual testing" },
  });
  await createApproval(API, key.token, {
    kind: "sandbox.pending",
    message: "Clear stuck job queue",
    requester_id: `sandbox-agent@${config.mailDomain}`,
    requester_name: "Sandbox Agent",
    environment: "Staging",
    identifiers: { queue: "webhooks-retry", depth: "1,204" },
  });

  console.log(
    JSON.stringify(
      {
        org,
        groups: { treasury, platform, security, data },
        alice: { userId: alice.userId, email: config.aliceEmail },
        bob: { userId: bob.userId, email: config.bobEmail },
        apiKey: key.token,
      },
      null,
      2,
    ),
  );
} else {
  console.error(`unknown command: ${command}`);
  process.exit(1);
}
