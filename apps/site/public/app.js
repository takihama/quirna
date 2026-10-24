/* Quirna site. Implements the Claude Design canvas "Quirna Site Dark New.dc.html":
   the timeline rail, the hero hold-to-approve, the four-stage walkthrough per
   origin (webhook or poll), the surfaces, the before/after table, the ledger
   and the two plans. No build step, no form: both CTAs go to the Console.

   The walkthrough's payloads are this repo's real API, which is a change of
   policy from ADR-0008 §2 — see the data section below and ADR-0008, revised.
   See docs/adr/0022-dark-redesign.md and docs/adr/0008-public-site.md. */

const CONSOLE = window.QUIRNA_CONSOLE_URL ?? "http://127.0.0.1:3001";

// ---------------------------------------------------------------- data
// Every payload below is the API this repo actually serves — see ADR-0008 §2,
// revised. The canvas's invented ones (`POST /v1/requests`, `sk_live_`,
// `release_token`, `params_hash`, an attested device, a `quirna/gate@v1`
// Action) named features that do not exist, so the one code a developer could
// read here was code that could not run. Shapes come from
// packages/sdk/src/types.ts; the pricing rows and the record note follow
// apps/api/src/plans.ts and ADR-0014.

const OK = "rgba(127,191,158,.9)";
const NO = "rgba(224,141,124,.9)";
const AUTO = "rgba(232,234,240,.22)";
const AMBER = "#E0A33E";
const INK = "#E8EAF0";
const DIM = "rgba(232,234,240,.6)";
const CALLBACK = "https://your-app/hooks/quirna";

/* The walkthrough names two installable packages and, until now, linked to
   neither: a reader who got as far as `npm i @quirna/sdk` had nowhere to
   click. The first stage now points at both: /docs (ZUR-50), the public read,
   and the published README on npm, still the full reference — ADR-0012 — so
   the walkthrough links to them rather than restating them, the same way the
   Console's key overlay does. */
const NPM = {
  sdk: "https://www.npmjs.com/package/@quirna/sdk",
  mcp: "https://www.npmjs.com/package/@quirna/mcp",
};

/* Four origins, not the canvas's five. The CI one was a `quirna/gate@v1`
   Action that does not exist; as "run the SDK in a step" it is the Backend
   pane again, so it earned nothing but length. */
const ORIGIN_ORDER = ["api", "agent", "access", "slack"];
const ORIGIN_LABELS = {
  api: "Backend",
  agent: "AI agent",
  access: "Internal tool",
  slack: "Slack",
};
const WAITS = [
  ["webhook", "Webhook"],
  ["poll", "Poll"],
];
/* Four stages, not five. The canvas's "Decision signed" pane existed to show
   a signature record made of `params_hash` and device posture — neither of
   which Quirna stores (decisions keep who, what, when and a signature). With
   the invention gone the pane showed the same phone as the one before it. */
const STAGES = [
  ["01", "Request received"],
  ["02", "Policy evaluated"],
  ["03", "Approvers decide"],
  ["04", "Result returned"],
];
/* `timed_out`, not the canvas's "expired": these are the literal values of
   `status` in APPROVAL_STATUSES, and the payloads below print them. */
const OUTCOMES = [
  ["approved", "Approved", OK],
  ["rejected", "Rejected", NO],
  ["timed_out", "Timed out", AUTO],
];
const OUT_LABEL = { approved: "Approved", rejected: "Rejected", timed_out: "Timed out" };
const OUT_INK = { approved: OK, rejected: NO, timed_out: DIM };

/* One SDK call per origin, in the two shapes the README names: `require`
   blocks until a human answers, `create` + `callback_url` returns at once and
   Quirna posts the decision back. `identifiers` is Record<string, string>, so
   the amounts below are strings — the canvas had them as cents. */
function originData(state) {
  const poll = state.wait === "poll";
  const call = poll
    ? "const decision = await quirna.approvals.require({"
    : "await quirna.approvals.create({";
  const cb = poll ? "" : `,\n  callback_url:\n    "${CALLBACK}"`;
  const o = {
    api: {
      chip: "SDK call",
      title: "Refund 2,500.00 USD",
      sub: "Ledger · order #124",
      kind: "payments.refund",
      tier: "Elevated",
      policy: "Customer Refund · amount > 1,000 USD",
      requires: "1 of Support Leads and 1 of Finance",
      rows: [
        ["amount", "2,500.00 USD"],
        ["order", "#124"],
      ],
      body: "The backend asks before it moves money, and moves it only on an approval.",
      code: `import { Quirna } from "@quirna/sdk";\n\n${call}\n  kind: "payments.refund",\n  message:\n    "Refund 2,500.00 USD to Ledger",\n  identifiers: {\n    amount: "2500.00",\n    currency: "USD",\n    order: "124"\n  },\n  requester_id: "billing-api",\n  environment: "Production"${cb}\n});`,
    },
    agent: {
      chip: "MCP server",
      title: "Delete 42 customer records",
      sub: "Support agent · cleanup task",
      kind: "data.bulk_delete",
      tier: "Critical",
      policy: "Destructive Data · rows > 10",
      requires: "1 of Data Owners and 1 of Security Leads",
      rows: [
        ["rows", "42"],
        ["scope", "customers"],
      ],
      body: "The agent has the credential, not the authority. Quirna is a tool it must call first — and you write none of it.",
      code: '{\n  "mcpServers": {\n    "quirna": {\n      "command": "npx",\n      "args": ["-y", "@quirna/mcp"],\n      "env": {\n        "QUIRNA_API_KEY": "ck_···"\n      }\n    }\n  }\n}\n\n→ The agent calls request_approval\n  on its own, and waits.',
    },
    access: {
      chip: "Backoffice",
      title: "Grant admin on billing-db",
      sub: "4 hours · read-write",
      kind: "iam.grant_temporary",
      tier: "Critical",
      policy: "Privileged Access · role is admin",
      requires: "1 of Security Leads",
      rows: [
        ["role", "admin"],
        ["window", "4 h"],
      ],
      body: "The admin panel keeps its button. It opens a request, not a session.",
      code: `import { Quirna } from "@quirna/sdk";\n\n${call}\n  kind: "iam.grant_temporary",\n  message:\n    "Grant admin on billing-db, 4 h",\n  identifiers: {\n    target: "billing-db",\n    role: "admin",\n    ttl: "4h"\n  },\n  requester_id: "backoffice",\n  environment: "Production"${cb}\n});`,
    },
    slack: {
      chip: "Mention",
      title: "Refund 2,500.00 USD",
      sub: "Ledger · order #124",
      kind: "payments.refund",
      tier: "Elevated",
      policy: "Customer Refund · amount > 1,000 USD",
      requires: "1 of Support Leads and 1 of Finance",
      rows: [
        ["amount", "2,500.00 USD"],
        ["order", "#124"],
      ],
      body: "Started by a person, in the channel where the problem lives. Slack can open a request. It can never decide one.",
      code: "@quirna refund 2,500 USD on\norder #124\n\n→ Quirna reads the message and,\n  when the policy needs a field it\n  was not given, asks for it in a\n  draft only you can see. Then one\n  request card, in-channel.",
    },
  };
  return o[state.origin] ?? o.api;
}

function tierInk(tier) {
  return tier === "Critical" ? NO : tier === "Routine" ? DIM : AMBER;
}

/* What actually comes back, in the two shapes. Both carry `status` from
   APPROVAL_STATUSES; the webhook adds `decision`, the go/no-go binary that
   collapses every not-approved into "rejected" so a handler branching on it
   fails closed. Both are trimmed, never invented. */
function polledFor(kind, outcome) {
  const decided = outcome === "timed_out" ? "null" : '"usr_a1b2···"';
  const count = outcome === "approved" ? "2" : "1";
  return `await quirna.approvals.wait(id)\n\n{\n  "id": "apr_8f2c···",\n  "kind": "${kind}",\n  "status": "${outcome}",\n  "decided_by": ${decided},\n  "approved_count": ${count},\n  "policy": {\n    "name": "Customer Refund",\n    "required_approvals": 2\n  }\n}`;
}

function webhookFor(kind, outcome) {
  const decision = outcome === "approved" ? "approved" : "rejected";
  const decided = outcome === "timed_out" ? "null" : '"usr_a1b2···"';
  return `POST ${CALLBACK}\nx-quirna-signature: ···\nx-quirna-event-id: evt_7c1a···\n\n{\n  "approval_id": "apr_8f2c···",\n  "kind": "${kind}",\n  "decision": "${decision}",\n  "status": "${outcome}",\n  "decided_by": ${decided},\n  "decided_at":\n    "2026-09-06T09:47:12Z",\n  "event_id": "evt_7c1a···"\n}`;
}

/** The four stages of the walkthrough for the current origin, wait mode and outcome. */
function stageData(state) {
  const d = originData(state);
  const poll = state.wait === "poll";
  const mcp = state.origin === "agent";
  const outLabel = OUT_LABEL[state.outcome];
  const approved = state.outcome === "approved";
  return [
    {
      leftHead: d.title,
      leftBody: d.body,
      facts: [
        ["kind", d.kind, INK],
        ["environment", "Production", INK],
        ["risk tier", d.tier, tierInk(d.tier)],
        ["requested by", mcp ? "support-agent" : "Dana Kessler", INK],
      ],
      codeLabel: "What you send",
      codeMeta: mcp ? "@quirna/mcp" : state.origin === "slack" ? "in channel" : "@quirna/sdk",
      /* Slack gets no link on purpose: it is installed from the Console and
         has no package or listing to read (ADR-0015), so there is nothing
         public to send anyone to yet. */
      codeMetaHref: mcp ? NPM.mcp : state.origin === "slack" ? null : NPM.sdk,
      /* Every origin gets a Docs link, Slack included, so it is not the one
         origin with nothing public to read. MCP has no page of its own yet. */
      codeMetaDocs: mcp || state.origin === "slack" ? "/docs" : "/docs/sdk",
      code: d.code,
      codeNote: mcp
        ? "The tool call waits for the human. None of this is code you maintain."
        : poll
          ? "require() blocks until someone answers, up to 15 minutes by default."
          : "create() returns at once, and Quirna posts the decision back to you.",
      nextLabel: "Evaluate policy",
    },
    {
      leftHead: d.policy,
      leftBody:
        "Nothing falls through. A kind with no Policy of its own lands on the org default, which has no condition and always asks a person (ADR-0026).",
      facts: [
        ["requires", d.requires, AMBER],
        ["expires after", "45 min", INK],
        ["self-approval", "not allowed", INK],
      ],
      codeLabel: "Immediate response",
      codeMeta: "201 created",
      code: '201 Created\n\n{\n  "id": "apr_8f2c···",\n  "status": "pending",\n  "tier": "elevated",\n  "timeout_at":\n    "2026-09-06T10:24:00Z",\n  "policy": {\n    "name": "Customer Refund",\n    "required_approvals": 2\n  }\n}',
      codeNote: "Returns in milliseconds. Nothing has run yet.",
      nextLabel: "Ask the approvers",
    },
    {
      leftHead: "On their own phones, not in your app",
      leftBody:
        "Approvers see the parameters and the risk tier — never who else was asked. Hold, then Face ID.",
      phone: true,
      outcomes: true,
      phoneFoot: approved
        ? "Signed 9:47 · 2 of 2"
        : state.outcome === "rejected"
          ? "Declined 9:46 · nothing runs"
          : "Nobody answered before the window closed",
      nextLabel: "Return the result",
      codeLabel: "While it is pending",
      codeMeta: poll ? "you wait" : "you carry on",
      code: poll
        ? '// require() is already doing this\n// for you: it polls until the\n// request leaves "pending", then\n// returns the decision.\n\nawait quirna.approvals.get(id)\n// → { "status": "pending",\n//     "approved_count": 0 }'
        : `// Nothing to do. create() already\n// returned and your handler moved\n// on.\n\n// Quirna will POST to\n// ${CALLBACK}\n// the moment it is decided — or\n// the window closes.`,
      codeNote:
        "An API key cannot decide. A decision needs an enrolled phone and a fresh biometric challenge, or the API refuses it.",
    },
    {
      leftHead: approved ? "Your code continues" : "Your code does nothing",
      leftBody: approved
        ? "Only approved means go. Quirna never touches your systems — it answers, you act."
        : "Rejected, timed out and cancelled are all not-approved. The attempt is recorded either way.",
      outcomes: true,
      facts: [
        ["outcome", outLabel, OUT_INK[state.outcome]],
        ["record", "kept while your org exists", INK],
        ["export", "jsonl · signed", INK],
      ],
      codeLabel: poll ? "What require() returns" : "Webhook to your app",
      codeMeta: poll ? "the decision" : "signed · verify it",
      code: poll ? polledFor(d.kind, state.outcome) : webhookFor(d.kind, state.outcome),
      codeNote: poll
        ? "Same answer by webhook if you would rather not wait."
        : state.outcome === "timed_out"
          ? "decision is the go/no-go and fails closed; status says it was nobody answering, not a no."
          : "Verify the Ed25519 signature before you act on it — verifyCallback() does it for you.",
      nextLabel: "Start over",
    },
  ];
}

const CONSOLE_ROWS = [
  ["Large Withdrawal", "amount > 100,000 USDC", "2 of Treasury Admins", "Critical", NO],
  ["Customer Refund", "amount > 1,000 USD", "1 Support Lead + 1 Finance", "Elevated", AMBER],
  ["Production Deploy", "migrations > 0", "1 of Platform Admins", "Elevated", AMBER],
  ["Key Rotation", "staging only", "1 of Platform Admins", "Routine", DIM],
];

/* The fourth column is the decision's signature, not a device: the decisions
   table keeps who, what, when, `signed_payload`, `signature` and `kid` — no
   posture, no attestation. An Auto-approved row has no human decision, so it
   has nothing to sign. */
const LEDGER = [
  ["09:47", "payments.refund", "usr_alice · usr_mateo", "signed · kid_3f2a", "approved"],
  ["09:46", "data.bulk_delete", "usr_mateo", "signed · kid_3f2a", "rejected"],
  ["09:44", "deploy.release", "—", "—", "pending"],
  ["09:38", "iam.grant_temporary", "policy · auto", "—", "auto"],
  ["09:31", "payments.refund", "—", "—", "timed_out"],
];
const LEDGER_DOT = { approved: OK, rejected: NO, pending: AMBER, auto: AUTO, timed_out: AUTO };
const LEDGER_INK = { approved: OK, rejected: NO, pending: AMBER, auto: DIM, timed_out: DIM };

// Limits are the plan ladder in apps/api/src/plans.ts (ADR-0009); retention is
// ADR-0014's "records are never deleted"; export is ADR-0017's signed JSONL.
// No SSO row on either card: there is no IdP behind one, and the `sso`
// entitlement left the ladder in ZUR-54 (ADR-0022 §3).
const FREE_FEATURES = [
  ["Approvers", "3", true],
  ["Policies", "2", true],
  ["Requests", "100 / month", true],
  ["Retention", "While your org exists", true],
  ["Export", "JSON Lines, unsigned", true],
];
const TEAM_FEATURES = [
  ["Approvers", "Unlimited"],
  ["Policies", "Unlimited"],
  ["Requests", "Unlimited"],
  ["Retention", "While your org exists"],
  ["Export", "Signed JSON Lines, verifiable"],
];

const GETS = [
  [
    "Anyone with the key can act.",
    "A leaked token or an agent gone wrong runs immediately.",
    "The action waits for a signature.",
    "No approved decision, nothing runs.",
  ],
  [
    "“Who approved this?” ends in Slack.",
    "Screenshots, threads, a log that says the service did it.",
    "A record an auditor accepts.",
    "Who, when, what was asked, and a signature against our public keys.",
  ],
  [
    "Approvals happen anywhere.",
    "A button in an admin panel or a thumbs-up in a channel. As weak as the account.",
    "Decisions come from an enrolled device.",
    "Biometrics on the approver’s own phone.",
  ],
  [
    "Thresholds live in code.",
    "Limits and approver lists scattered across services, changed by deploy.",
    "Policy in one place.",
    "Groups and thresholds in the console. No deploy.",
  ],
];

// --------------------------------------------------------------- state

const state = {
  origin: "api",
  stage: 0,
  wait: "webhook",
  outcome: "approved",
  active: "",
};

const $ = (id) => document.getElementById(id);

function esc(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

// -------------------------------------------------------------- render

function chipHtml(action, key, label, on, dot) {
  return `<button type="button" class="chip${on ? " on" : ""}" data-action="${action}" data-${action}="${key}">${dot ? `<i style="background:${dot}"></i>` : ""}${esc(label)}</button>`;
}

function renderControls() {
  $("origins").innerHTML = ORIGIN_ORDER.map((key) =>
    chipHtml("origin", key, ORIGIN_LABELS[key], state.origin === key),
  ).join("");
  $("waits").innerHTML = WAITS.map(([key, label]) =>
    chipHtml("wait", key, label, state.wait === key),
  ).join("");
}

function renderStages() {
  $("stages").innerHTML = STAGES.map(([n, label], i) => {
    const cls = i === state.stage ? " on" : i < state.stage ? " done" : "";
    return `<button type="button" class="stage${cls}" data-action="stage" data-stage="${i}">
      <span class="stage-tick"></span>
      <span class="stage-top"><i class="stage-dot"></i><span class="stage-n">${n}</span></span>
      <span class="stage-label">${esc(label)}</span>
    </button>`;
  }).join("");
  $("stage-name").textContent = STAGES[state.stage][1];
  const counter = `step ${state.stage + 1} of ${STAGES.length}`;
  $("counter").textContent = counter;
  $("counter-m").textContent = counter;
}

function phoneHtml(d, st) {
  const signed = Boolean(st.outcomes);
  const rejected = signed && state.outcome === "rejected";
  const approved = signed && state.outcome === "approved";
  return `<div class="mini">
    <div class="mini-screen">
      <div class="tier" style="color:${tierInk(d.tier)}">
        <span class="dot"></span>
        <span class="name">${esc(d.tier)}</span>
        <span class="exp">expires 10:24</span>
      </div>
      <div class="mini-title">${esc(d.title)}</div>
      <div class="phone-sub">${esc(d.sub)}</div>
      <div class="rule"></div>
      <div class="rows">${d.rows
        .map(
          ([k, v]) =>
            `<div class="row-kv"><span class="k">${esc(k)}</span><span class="v">${esc(v)}</span></div>`,
        )
        .join("")}</div>
      <div class="decide">
        <div class="btn-reject${rejected ? " filled" : ""}" style="opacity:${signed && !rejected ? 0.35 : 1}"><span class="fill"></span><span class="label">${rejected ? "Rejected" : "Reject"}</span></div>
        <div class="btn-approve${approved ? " filled" : ""}" style="opacity:${signed && !approved ? 0.35 : 1}"><span class="fill"></span><span class="label">${approved ? "Approved" : "Approve"}</span></div>
      </div>
      <div class="hold-foot">${esc(st.phoneFoot)}</div>
      <div class="phone-note">If nobody signs, nothing runs.</div>
    </div>
  </div>`;
}

function renderPanes() {
  const d = originData(state);
  const st = stageData(state)[state.stage];

  let left = `<div class="pane-head">${esc(st.leftHead)}</div>
    <div class="pane-body">${esc(st.leftBody)}</div>`;

  if (st.facts) {
    left += `<div class="facts">${st.facts
      .map(
        ([k, v, ink]) =>
          `<div class="fact"><span class="k">${esc(k)}</span><span class="v" style="color:${ink}">${esc(v)}</span></div>`,
      )
      .join("")}<div class="hr soft"></div></div>`;
  }
  if (st.phone) left += phoneHtml(d, st);
  if (st.outcomes) {
    left += `<div class="outcomes"><div class="control-label">Outcome</div>${OUTCOMES.map(
      ([key, label, dot]) => chipHtml("outcome", key, label, state.outcome === key, dot),
    ).join("")}</div>`;
  }

  $("pane-left").innerHTML = left;
  $("next-label").textContent = `${st.nextLabel} →`;
  let meta = st.codeMetaHref
    ? `<a class="code-meta is-link" href="${esc(st.codeMetaHref)}" target="_blank" rel="noreferrer noopener">${esc(st.codeMeta)} ↗</a>`
    : `<span class="code-meta">${esc(st.codeMeta)}</span>`;
  if (st.codeMetaDocs) {
    meta = `<span class="code-metas">${meta}<a class="code-meta is-link" href="${esc(st.codeMetaDocs)}">Docs ↗</a></span>`;
  }
  $("pane-right").innerHTML = `<div class="code-head">
      <span class="code-label">${esc(st.codeLabel)}</span>
      ${meta}
    </div>
    <pre class="code">${esc(st.code)}</pre>
    <div class="code-note">${esc(st.codeNote)}</div>`;
}

function renderWalkthrough() {
  renderControls();
  renderStages();
  renderPanes();
}

function renderStatic() {
  $("console-rows").innerHTML = CONSOLE_ROWS.map(
    ([name, when, req, tier, dot]) =>
      `<div class="console-row">
        <div><div class="cr-name">${esc(name)}</div><div class="cr-when">${esc(when)}</div></div>
        <div class="cr-req">${esc(req)}</div>
        <div class="cr-tier" style="color:${dot}"><i></i><span>${esc(tier)}</span></div>
      </div>`,
  ).join("");

  $("ledger").innerHTML = LEDGER.map(
    ([t, action, by, device, out]) =>
      `<div class="ledger-row">
        <div class="l-t">${esc(t)}</div>
        <div class="l-action">${esc(action)}</div>
        <div class="l-by">${esc(by)}</div>
        <div class="l-device">${esc(device)}</div>
        <div class="l-out" style="color:${LEDGER_INK[out]}"><i style="background:${LEDGER_DOT[out]}"></i><span>${esc(out)}</span></div>
        <div class="l-meta">${esc(t)} · ${esc(by)} · ${esc(device)}</div>
      </div>`,
  ).join("");

  $("gets").innerHTML = GETS.map(
    ([before, beforeBody, after, afterBody]) =>
      `<div class="get">
        <div class="get-before"><div class="get-t">${esc(before)}</div><div class="get-b">${esc(beforeBody)}</div></div>
        <div class="get-sep"></div>
        <div class="get-after"><div class="get-t">${esc(after)}</div><div class="get-b">${esc(afterBody)}</div></div>
      </div>`,
  ).join("");

  const feature = ([k, v, on = true]) =>
    `<div class="feature" style="opacity:${on ? 1 : 0.6}"><span class="k">${esc(k)}</span><span class="v">${esc(v)}</span></div>`;
  $("free-features").innerHTML =
    `${FREE_FEATURES.map(feature).join("")}<div class="hr soft"></div>`;
  $("team-features").innerHTML =
    `${TEAM_FEATURES.map(feature).join("")}<div class="hr soft"></div>`;

  // `plan=team` lands a new signup on the Console's Billing area, where the
  // checkout is: paying needs an organization to charge for (ZUR-29).
  for (const link of document.querySelectorAll("[data-console]")) {
    const plan = link.dataset.plan ? `&plan=${link.dataset.plan}` : "";
    link.href = link.hasAttribute("data-signup") ? `${CONSOLE}/?signup=1${plan}` : CONSOLE;
  }
}

// ------------------------------------------------------- hero hold

// Either button can be held. One reject ends the request (docs/approval-flow.md),
// so it goes straight to Rejected; an approve is the second of two signatures.
const hold = { pct: 0, done: false, intent: "approve", timer: 0, reset: 0 };

const HOLD_COPY = {
  approve: { idle: "Approve", busy: "Approving…", done: "Approved", foot: "Signed · 2 of 2" },
  reject: { idle: "Reject", busy: "Rejecting…", done: "Rejected", foot: "Rejected · nothing runs" },
};

function paintHold() {
  for (const intent of ["approve", "reject"]) {
    const prefix = intent === "approve" ? "hero-hold" : "hero-reject";
    const active = hold.intent === intent;
    const pct = active ? hold.pct : 0;
    const copy = HOLD_COPY[intent];
    $(`${prefix}-fill`).style.width = `${pct}%`;
    $(`${prefix}-label`).textContent =
      active && hold.done ? copy.done : pct > 0 ? copy.busy : copy.idle;
    $(prefix).style.opacity = hold.done && !active ? "0.35" : "";
  }
  $("hero-hold-foot").textContent = hold.done
    ? HOLD_COPY[hold.intent].foot
    : "Hold to sign · Face ID";
  const rejected = hold.done && hold.intent === "reject";
  $("hero-halo").style.background = rejected
    ? "radial-gradient(circle, rgba(224,141,124,.22) 0%, rgba(0,0,0,0) 62%)"
    : hold.done
      ? "radial-gradient(circle, rgba(127,191,158,.24) 0%, rgba(0,0,0,0) 62%)"
      : `radial-gradient(circle, rgba(224,163,62,${(0.22 + hold.pct * 0.0012).toFixed(3)}) 0%, rgba(0,0,0,0) 62%)`;
  $("pending-dot").classList.toggle("done", hold.done && !rejected);
  $("pending-dot").classList.toggle("rejected", rejected);
}

function scheduleHoldReset() {
  clearTimeout(hold.reset);
  hold.reset = setTimeout(() => {
    hold.pct = 0;
    hold.done = false;
    paintHold();
  }, 1800);
}

function holdStart(event, intent) {
  if (hold.done) return;
  if (event.pointerType === "mouse" && event.button !== 0) return;
  event.preventDefault();
  try {
    event.currentTarget.setPointerCapture(event.pointerId);
  } catch {
    /* capture is a nicety */
  }
  hold.intent = intent;
  hold.pct = 0;
  clearInterval(hold.timer);
  hold.timer = setInterval(() => {
    hold.pct = Math.min(100, hold.pct + 2.2);
    if (hold.pct >= 100) {
      clearInterval(hold.timer);
      hold.done = true;
      scheduleHoldReset();
    }
    paintHold();
  }, 16);
}

function holdEnd() {
  clearInterval(hold.timer);
  if (!hold.done) {
    hold.pct = 0;
    paintHold();
  } else {
    scheduleHoldReset();
  }
}

// -------------------------------------------------------- scroll spy
// The rail's amber fill grows to the section in view; that section's node
// lights up; "Top" appears once the hero is behind you.

const NODES = ["walkthrough", "surfaces", "why", "record", "pricing", "contact"];

function onScroll() {
  const vh = window.innerHeight;
  const mid = vh * 0.45;
  let active = "";
  for (const id of NODES) {
    const el = $(id);
    if (el && el.getBoundingClientRect().top <= mid) active = id;
  }
  // Contact is too short to ever reach the midline: at the bottom of the
  // page it is the section being read.
  const atBottom = window.scrollY + vh >= document.documentElement.scrollHeight - 2;
  if (atBottom) active = NODES[NODES.length - 1];
  const walkthrough = $("walkthrough");
  const past = Boolean(walkthrough) && walkthrough.getBoundingClientRect().top < vh * 0.6;
  $("to-top").classList.toggle("show", past);

  if (active !== state.active) {
    state.active = active;
    for (const id of NODES) $(id)?.classList.toggle("is-active", id === active);
  }
  let railH = 600;
  const board = $("top");
  const node = active ? document.querySelector(`#${active} .node-dot`) : null;
  if (board && node) {
    const r = node.getBoundingClientRect();
    railH = Math.round(r.top + r.height / 2 - board.getBoundingClientRect().top);
  }
  $("rail-fill").style.height = `${railH}px`;
}

// -------------------------------------------------------------- events

document.addEventListener("click", (event) => {
  const target = event.target.closest("[data-action]");
  if (!target) return;
  const action = target.dataset.action;

  if (action === "home") {
    event.preventDefault();
    window.scrollTo({ top: 0, behavior: "smooth" });
  } else if (action === "origin") {
    state.origin = target.dataset.origin;
    state.stage = 0;
    renderWalkthrough();
  } else if (action === "wait") {
    state.wait = target.dataset.wait;
    renderControls();
    renderPanes();
  } else if (action === "stage") {
    state.stage = Number(target.dataset.stage);
    renderStages();
    renderPanes();
  } else if (action === "outcome") {
    state.outcome = target.dataset.outcome;
    renderPanes();
  } else if (action === "next") {
    state.stage = state.stage >= STAGES.length - 1 ? 0 : state.stage + 1;
    renderStages();
    renderPanes();
  } else if (action === "prev") {
    state.stage = Math.max(0, state.stage - 1);
    renderStages();
    renderPanes();
  }
});

for (const [id, intent] of [
  ["hero-hold", "approve"],
  ["hero-reject", "reject"],
]) {
  const button = $(id);
  button.addEventListener("pointerdown", (event) => holdStart(event, intent));
  button.addEventListener("pointerup", holdEnd);
  button.addEventListener("pointercancel", holdEnd);
  button.addEventListener("pointerleave", holdEnd);
  button.addEventListener("contextmenu", (event) => event.preventDefault());
  button.addEventListener("keydown", (event) => {
    if (event.repeat || (event.key !== " " && event.key !== "Enter")) return;
    event.preventDefault();
    holdStart({ pointerType: "keyboard", preventDefault() {}, currentTarget: button }, intent);
  });
  button.addEventListener("keyup", holdEnd);
}

document.addEventListener("scroll", onScroll, { passive: true });
window.addEventListener("resize", onScroll);

// ---------------------------------------------------------------- boot

renderWalkthrough();
renderStatic();
paintHold();
onScroll();
