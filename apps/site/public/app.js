/* Quirna site. Implements the Claude Design canvas "Quirna Site Dark New.dc.html":
   the timeline rail, the hero hold-to-approve, the five-stage walkthrough per
   origin (webhook or poll), the surfaces, the before/after table, the ledger
   and the two plans. No build step, no form: both CTAs go to the Console.
   See docs/adr/0022-dark-redesign.md and docs/adr/0008-public-site.md. */

const CONSOLE = window.QUIRNA_CONSOLE_URL ?? "http://127.0.0.1:3001";

// ---------------------------------------------------------------- data
// Walkthrough copy and sample payloads are verbatim from the canvas: they are
// the product story, not the API reference (ADR-0008 §2). The pricing rows and
// the record note follow apps/api/src/plans.ts and ADR-0014 instead.

const OK = "rgba(127,191,158,.9)";
const NO = "rgba(224,141,124,.9)";
const AUTO = "rgba(232,234,240,.22)";
const AMBER = "#E0A33E";
const INK = "#E8EAF0";
const DIM = "rgba(232,234,240,.6)";
const CALLBACK = "https://your-app/hooks/quirna";

const ORIGIN_ORDER = ["api", "agent", "deploy", "access", "slack"];
const ORIGIN_LABELS = {
  api: "Backend",
  agent: "AI agent",
  deploy: "CI pipeline",
  access: "Internal tool",
  slack: "Slack",
};
const WAITS = [
  ["webhook", "Webhook"],
  ["poll", "Poll"],
];
const STAGES = [
  ["01", "Request received"],
  ["02", "Policy evaluated"],
  ["03", "Approvers reached"],
  ["04", "Decision signed"],
  ["05", "Result returned"],
];
const OUTCOMES = [
  ["approved", "Approved", OK],
  ["rejected", "Rejected", NO],
  ["expired", "Expired", AUTO],
];
const OUT_LABEL = { approved: "Approved", rejected: "Rejected", expired: "Expired" };
const OUT_INK = { approved: OK, rejected: NO, expired: DIM };

function originData(state) {
  const cb = state.wait === "poll" ? "" : `,\n  "callback_url":\n    "${CALLBACK}"`;
  const o = {
    api: {
      chip: "REST call",
      title: "Refund 2,500.00 USD",
      sub: "Ledger · order #124",
      action: "payments.refund",
      tier: "Elevated",
      policy: "Customer Refund · amount > 1,000 USD",
      requires: "1 of Support Leads and 1 of Finance",
      rows: [
        ["amount", "2,500.00 USD"],
        ["order", "#124"],
      ],
      body: "The backend posts the intent and blocks on the webhook. Money never moves on its own.",
      code: `POST /v1/requests\nAuthorization: Bearer sk_live_···\n\n{\n  "action": "payments.refund",\n  "environment": "production",\n  "params": {\n    "amount": 250000,\n    "currency": "USD",\n    "order": "124"\n  },\n  "requested_by": "usr_dana"${cb}\n}`,
    },
    agent: {
      chip: "Tool call",
      title: "Delete 42 customer records",
      sub: "Support agent · cleanup task",
      action: "data.bulk_delete",
      tier: "Critical",
      policy: "Destructive Data · rows > 10",
      requires: "1 of Data Owners and 1 of Security Leads",
      rows: [
        ["rows", "42"],
        ["scope", "customers"],
      ],
      body: "The agent has the credential, not the authority. Quirna is the tool it calls first.",
      code: 'POST /v1/requests\nAuthorization: Bearer sk_live_···\n\n{\n  "action": "data.bulk_delete",\n  "environment": "production",\n  "params": { "table": "customers", "rows": 42 },\n  "requested_by": "agent_support_v3",\n  "context": { "prompt_id": "run_8812" }\n}',
    },
    deploy: {
      chip: "Deploy gate",
      title: "Deploy api@4.19.0",
      sub: "production · 14 migrations",
      action: "deploy.release",
      tier: "Elevated",
      policy: "Production Deploy · migrations > 0",
      requires: "1 of Platform Admins",
      rows: [
        ["version", "4.19.0"],
        ["migrations", "14"],
      ],
      body: "The pipeline stops at a gate. Green means someone signed.",
      code: "# .ci/release.yml\n- name: Human gate\n  uses: quirna/gate@v1\n  with:\n    action: deploy.release\n    environment: production\n    params: |\n      version=4.19.0\n      migrations=14\n    block: true",
    },
    access: {
      chip: "Backoffice",
      title: "Grant admin on billing-db",
      sub: "4 hours · read-write",
      action: "iam.grant_temporary",
      tier: "Critical",
      policy: "Privileged Access · scope in pii",
      requires: "1 of Security Leads",
      rows: [
        ["role", "admin"],
        ["window", "4 h"],
      ],
      body: "The admin panel keeps its button. It opens a request, not a session.",
      code: 'POST /v1/requests\nAuthorization: Bearer sk_live_···\n\n{\n  "action": "iam.grant_temporary",\n  "environment": "production",\n  "params": {\n    "target": "billing-db",\n    "role": "admin",\n    "ttl_seconds": 14400\n  },\n  "requested_by": "usr_mira"\n}',
    },
    slack: {
      chip: "Mention",
      title: "Refund 2,500.00 USD",
      sub: "Ledger · order #124",
      action: "payments.refund",
      tier: "Elevated",
      policy: "Customer Refund · amount > 1,000 USD",
      requires: "1 of Support Leads and 1 of Finance",
      rows: [
        ["amount", "2,500.00 USD"],
        ["order", "#124"],
      ],
      body: "Started by a person, in the channel where the problem lives. Slack can open a request. It can never decide one.",
      code: '@quirna request approval for a\n$2,500 refund for order #124\n\n→ Quirna parses the message,\n  asks for the one field the policy\n  needs, and posts a single request\n  card in-channel.\n\n  origin: "slack:C0292"',
    },
  };
  return o[state.origin] ?? o.api;
}

function tierInk(tier) {
  return tier === "Critical" ? NO : tier === "Routine" ? DIM : AMBER;
}

function resultBody(action, outcome) {
  const head = `{\n  "event": "request.${outcome}",\n  "id": "req_4471",\n  "action": "${action}",\n`;
  if (outcome === "approved") {
    return `${head}  "signatures": [\n    { "user": "usr_alice", "at": "09:44:02Z",\n      "device": "attested" },\n    { "user": "usr_mateo", "at": "09:47:12Z",\n      "device": "attested" }\n  ],\n  "release_token": "rel_9f2c···"\n}`;
  }
  if (outcome === "rejected") {
    return `${head}  "rejected_by": "usr_mateo",\n  "at": "09:46:31Z",\n  "release_token": null\n}`;
  }
  return `${head}  "signatures_collected": 1,\n  "signatures_required": 2,\n  "release_token": null\n}`;
}

function webhookFor(action, outcome) {
  return `POST ${CALLBACK}\n\n${resultBody(action, outcome)}`;
}

function polledFor(action, outcome) {
  return `GET /v1/requests/req_4471\n\n200 OK\n\n${resultBody(action, outcome).replace(
    `"event": "request.${outcome}"`,
    `"status": "${outcome}"`,
  )}`;
}

/** The five stages of the walkthrough for the current origin, wait mode and outcome. */
function stageData(state) {
  const d = originData(state);
  const poll = state.wait === "poll";
  const outLabel = OUT_LABEL[state.outcome];
  return [
    {
      leftLabel: `Origin · ${d.chip}`,
      leftHead: d.title,
      leftBody: d.body,
      facts: [
        ["action", d.action, INK],
        ["environment", "production", INK],
        ["risk tier", d.tier, tierInk(d.tier)],
        ["requested by", state.origin === "agent" ? "agent_support_v3" : "Dana Kessler", INK],
      ],
      codeLabel: "What you send",
      codeMeta:
        state.origin === "deploy"
          ? "ci config"
          : state.origin === "slack"
            ? "in channel"
            : "https api",
      code: d.code,
      codeNote: poll
        ? "Your code describes the action, then polls for the answer."
        : "Your code describes the action and moves on. We call you back.",
      nextLabel: "Evaluate policy",
    },
    {
      leftLabel: "Policy · matched",
      leftHead: d.policy,
      leftBody: "No matching policy, no request. Rejected, never quietly allowed.",
      facts: [
        ["requires", d.requires, AMBER],
        ["expires after", "45 min", INK],
        ["self-approval", "not allowed", INK],
      ],
      codeLabel: "Immediate response",
      codeMeta: "202 accepted",
      code: '202 Accepted\n\n{\n  "id": "req_4471",\n  "status": "pending",\n  "signatures_required": 2,\n  "expires_at": "2026-09-06T10:24:00Z"\n}',
      codeNote: "Returns in milliseconds. Nothing has run yet.",
      nextLabel: "Notify approvers",
    },
    {
      leftLabel: "Approvers · reached",
      leftHead: "On their own devices, not in your app",
      leftBody: "Approvers see the parameters and the risk tier — never who else was asked.",
      phone: true,
      phoneFoot: "Hold to sign · Face ID",
      nextLabel: "Sign the decision",
      codeLabel: "While it is pending",
      codeMeta: poll ? "you poll" : "you wait",
      code: poll
        ? 'GET /v1/requests/req_4471\n\n{\n  "status": "pending",\n  "signatures_collected": 0,\n  "signatures_required": 2\n}\n\n# Poll every few seconds. No\n# release_token yet, nothing to run.'
        : `# Nothing to do. Your handler\n# returned 202 and moved on.\n\n# Quirna will POST to\n# ${CALLBACK}\n# the moment a decision is signed\n# — or the window expires.`,
      codeNote: "There is no approve endpoint. A decision can only come from an enrolled device.",
    },
    {
      leftLabel: "Decision · signed",
      leftHead: `${outLabel} on an attested device`,
      leftBody:
        "Hold, then Face ID. Quirna stores the signature, device posture and a hash of what was shown.",
      phone: true,
      outcomes: true,
      phoneFoot:
        state.outcome === "approved"
          ? "Signed 9:47 · device posture recorded"
          : state.outcome === "rejected"
            ? "Signed 9:46 · device posture recorded"
            : "Expired · the window closed before anyone signed",
      nextLabel: "Return the result",
      codeLabel: "Signature record",
      codeMeta: "immutable",
      code: `{\n  "request": "req_4471",\n  "outcome": "${state.outcome}",\n  "signatures": ${state.outcome === "approved" ? "2" : "1"},\n  "device": {\n    "attested": true,\n    "biometric": true\n  },\n  "params_hash": "sha256:7c1a···"\n}`,
      codeNote: "Change the amount afterwards and the token no longer matches.",
    },
    {
      leftLabel: `Result · ${outLabel.toLowerCase()}`,
      leftHead:
        state.outcome === "approved" ? "Your system executes, once" : "Your system does nothing",
      leftBody:
        state.outcome === "approved"
          ? "The webhook carries a single-use release token. Quirna never touches your systems."
          : "No token, nothing runs. The attempt is still recorded.",
      outcomes: true,
      facts: [
        ["outcome", outLabel, OUT_INK[state.outcome]],
        ["record", "kept while your org exists", INK],
        ["export", "jsonl · signed", INK],
      ],
      codeLabel: poll ? "Your next poll" : "Webhook to your app",
      codeMeta: poll ? "200 · final" : "signed payload",
      code: poll ? polledFor(d.action, state.outcome) : webhookFor(d.action, state.outcome),
      codeNote: poll
        ? "Same payload by webhook if you prefer not to poll."
        : "Same payload by GET if you prefer to poll.",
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

const LEDGER = [
  ["09:47", "payments.refund", "usr_alice · usr_mateo", "attested · biometric", "approved"],
  ["09:46", "data.bulk_delete", "usr_mateo", "attested · biometric", "rejected"],
  ["09:44", "deploy.release", "—", "—", "pending"],
  ["09:38", "iam.grant_temporary", "policy · auto", "—", "auto"],
  ["09:31", "payments.refund", "—", "—", "expired"],
];
const LEDGER_DOT = { approved: OK, rejected: NO, pending: AMBER, auto: AUTO, expired: AUTO };
const LEDGER_INK = { approved: OK, rejected: NO, pending: AMBER, auto: DIM, expired: DIM };

// Limits are the plan ladder in apps/api/src/plans.ts (ADR-0009); retention is
// ADR-0014's "records are never deleted"; export is ADR-0017's signed JSONL.
const FREE_FEATURES = [
  ["Approvers", "3", true],
  ["Policies", "2", true],
  ["Requests", "100 / month", true],
  ["Retention", "While your org exists", true],
  ["Export", "JSON Lines, unsigned", true],
  ["SSO", "Not included", false],
];
const TEAM_FEATURES = [
  ["Approvers", "Unlimited"],
  ["Policies", "Unlimited"],
  ["Requests", "Unlimited"],
  ["Retention", "While your org exists"],
  ["Export", "Signed JSON Lines, verifiable"],
  ["SSO", "Single sign-on only"],
];

const GETS = [
  [
    "Anyone with the key can act.",
    "A leaked token or an agent gone wrong runs immediately.",
    "The action waits for a signature.",
    "No signature, no release token, nothing runs.",
  ],
  [
    "“Who approved this?” ends in Slack.",
    "Screenshots, threads, a log that says the service did it.",
    "A record an auditor accepts.",
    "Who, when, which device, and a hash of what they saw.",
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
  const counter = `step ${state.stage + 1} of 5`;
  $("counter").textContent = counter;
  $("counter-m").textContent = counter;
}

function phoneHtml(d, st) {
  const signed = state.stage >= 3;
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

  let left = `<div class="pane-label">${esc(st.leftLabel)}</div>
    <div class="pane-head">${esc(st.leftHead)}</div>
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
  $("pane-right").innerHTML = `<div class="code-head">
      <span class="code-label">${esc(st.codeLabel)}</span>
      <span class="code-meta">${esc(st.codeMeta)}</span>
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
        <div class="get-before"><div class="get-eyebrow dim">Without Quirna</div><div class="get-t">${esc(before)}</div><div class="get-b">${esc(beforeBody)}</div></div>
        <div class="get-sep"></div>
        <div class="get-after"><div class="get-eyebrow amber">With Quirna</div><div class="get-t">${esc(after)}</div><div class="get-b">${esc(afterBody)}</div></div>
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

const hold = { pct: 0, done: false, timer: 0, reset: 0 };

function paintHold() {
  $("hero-hold-fill").style.width = `${hold.pct}%`;
  $("hero-hold-label").textContent = hold.done
    ? "Approved"
    : hold.pct > 0
      ? "Approving…"
      : "Approve";
  $("hero-hold-foot").textContent = hold.done ? "Signed · 2 of 2" : "Hold to sign · Face ID";
  $("hero-halo").style.background = hold.done
    ? "radial-gradient(circle, rgba(127,191,158,.24) 0%, rgba(0,0,0,0) 62%)"
    : `radial-gradient(circle, rgba(224,163,62,${(0.22 + hold.pct * 0.0012).toFixed(3)}) 0%, rgba(0,0,0,0) 62%)`;
  $("pending-dot").classList.toggle("done", hold.done);
}

function scheduleHoldReset() {
  clearTimeout(hold.reset);
  hold.reset = setTimeout(() => {
    hold.pct = 0;
    hold.done = false;
    paintHold();
  }, 1800);
}

function holdStart(event) {
  if (hold.done) return;
  if (event.pointerType === "mouse" && event.button !== 0) return;
  event.preventDefault();
  try {
    event.currentTarget.setPointerCapture(event.pointerId);
  } catch {
    /* capture is a nicety */
  }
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
    state.stage = state.stage >= 4 ? 0 : state.stage + 1;
    renderStages();
    renderPanes();
  } else if (action === "prev") {
    state.stage = Math.max(0, state.stage - 1);
    renderStages();
    renderPanes();
  }
});

const heroHold = $("hero-hold");
heroHold.addEventListener("pointerdown", holdStart);
heroHold.addEventListener("pointerup", holdEnd);
heroHold.addEventListener("pointercancel", holdEnd);
heroHold.addEventListener("pointerleave", holdEnd);
heroHold.addEventListener("contextmenu", (event) => event.preventDefault());
heroHold.addEventListener("keydown", (event) => {
  if (event.repeat || (event.key !== " " && event.key !== "Enter")) return;
  event.preventDefault();
  holdStart({ pointerType: "keyboard", preventDefault() {}, currentTarget: heroHold });
});
heroHold.addEventListener("keyup", holdEnd);

document.addEventListener("scroll", onScroll, { passive: true });
window.addEventListener("resize", onScroll);

// ---------------------------------------------------------------- boot

renderWalkthrough();
renderStatic();
paintHold();
onScroll();
