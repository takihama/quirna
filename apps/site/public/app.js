/* Quirna site. Implements the Claude Design canvas "Quirna Site.dc.html":
   hero hold-to-approve, the five-stage walkthrough per origin, the
   before/after table and the waitlist form (POST /v1/waitlist). No build
   step. See docs/adr/0008-public-site.md. */

const API = window.QUIRNA_API_URL ?? "http://127.0.0.1:3000";

// ---------------------------------------------------------------- data
// Copy and sample payloads are verbatim from the canvas.

const ORIGINS = {
  api: {
    label: "Backend",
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
    body: "A fintech backend refuses to move money on its own. It posts the intent to Quirna and blocks on the webhook.",
    code: 'POST /v1/requests\nAuthorization: Bearer sk_live_···\n\n{\n  "action": "payments.refund",\n  "environment": "production",\n  "params": {\n    "amount": 250000,\n    "currency": "USD",\n    "order": "124"\n  },\n  "requested_by": "usr_dana"\n}',
  },
  agent: {
    label: "AI agent",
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
    body: "The agent has the credential but not the authority. Quirna is the tool it must call before the destructive one resolves.",
    code: 'POST /v1/requests\nAuthorization: Bearer sk_live_···\n\n{\n  "action": "data.bulk_delete",\n  "environment": "production",\n  "params": { "table": "customers", "rows": 42 },\n  "requested_by": "agent_support_v3",\n  "context": { "prompt_id": "run_8812" }\n}',
  },
  deploy: {
    label: "CI pipeline",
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
    body: "The pipeline stops at a gate step instead of a Slack ping nobody owns. Green means someone signed for it.",
    code: "# .ci/release.yml\n- name: Human gate\n  uses: quirna/gate@v1\n  with:\n    action: deploy.release\n    environment: production\n    params: |\n      version=4.19.0\n      migrations=14\n    block: true",
  },
  access: {
    label: "Internal tool",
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
    body: "An internal admin panel keeps its button, but the button now opens a request instead of a session.",
    code: 'POST /v1/requests\nAuthorization: Bearer sk_live_···\n\n{\n  "action": "iam.grant_temporary",\n  "environment": "production",\n  "params": {\n    "target": "billing-db",\n    "role": "admin",\n    "ttl_seconds": 14400\n  },\n  "requested_by": "usr_mira"\n}',
  },
  slack: {
    label: "Slack",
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
    body: "A person starts this one, in the channel where the problem is already being discussed. Slack can open a request. It can never decide one.",
    code: '@quirna request approval for a\n$2,500 refund for order #124\n\n→ Quirna parses the message,\n  asks for the one field the policy\n  needs, and posts a single request\n  card in-channel.\n\n  origin: "slack:C0292"',
  },
};

const ORIGIN_ORDER = ["api", "agent", "deploy", "access", "slack"];

const STAGES = [
  ["01", "Request received"],
  ["02", "Policy evaluated"],
  ["03", "Approvers reached"],
  ["04", "Decision signed"],
  ["05", "Result returned"],
];

const OUTCOMES = [
  ["approved", "Approved", "var(--ok)"],
  ["rejected", "Rejected", "#8E2B1C"],
  ["expired", "Expired", "#5A6B7A"],
];

const OUT_LABEL = { approved: "Approved", rejected: "Rejected", expired: "Expired" };

const GETS = [
  [
    "Anyone with the key can act.",
    "A leaked token, a compromised dashboard or an agent gone wrong executes immediately.",
    "The action waits for a signature.",
    "No release token, nothing runs — not even for whoever holds the credential.",
  ],
  [
    "“Who approved this?” ends in Slack.",
    "Screenshots, threads and a log line that says the service did it.",
    "A record an auditor accepts.",
    "Who signed, when, on what device, and a hash of the exact parameters shown.",
  ],
  [
    "Approvals happen wherever.",
    "A button in your admin panel or a thumbs-up in a channel — both as weak as the account.",
    "Decisions come from an enrolled device.",
    "Biometrics on the approver’s own phone, off every surface an attacker reaches first.",
  ],
  [
    "Thresholds live in code.",
    "Amount limits and approver lists scattered across services, changed by deploy.",
    "Policy in one place.",
    "Groups, thresholds and combinations in the console — changed without shipping.",
  ],
];

function tierInk(tier) {
  return tier === "Critical" ? "#B4331F" : tier === "Routine" ? "#5A6B7A" : "#9A6816";
}

function outcomeInk(outcome) {
  return outcome === "approved" ? "var(--ok)" : outcome === "rejected" ? "#8E2B1C" : "#5A6B7A";
}

function webhookFor(action, outcome) {
  return {
    approved:
      'POST https://your-app/hooks/quirna\n\n{\n  "event": "request.approved",\n  "id": "req_4471",\n  "action": "' +
      action +
      '",\n  "signatures": [\n    { "user": "usr_alice", "at": "09:44:02Z",\n      "device": "attested" },\n    { "user": "usr_mateo", "at": "09:47:12Z",\n      "device": "attested" }\n  ],\n  "release_token": "rel_9f2c···"\n}',
    rejected:
      'POST https://your-app/hooks/quirna\n\n{\n  "event": "request.rejected",\n  "id": "req_4471",\n  "action": "' +
      action +
      '",\n  "rejected_by": "usr_mateo",\n  "at": "09:46:31Z",\n  "release_token": null\n}',
    expired:
      'POST https://your-app/hooks/quirna\n\n{\n  "event": "request.expired",\n  "id": "req_4471",\n  "action": "' +
      action +
      '",\n  "signatures_collected": 1,\n  "signatures_required": 2,\n  "release_token": null\n}',
  }[outcome];
}

/** The five stages of the walkthrough for the current origin + outcome. */
function stageData(state) {
  const d = ORIGINS[state.origin] ?? ORIGINS.api;
  const outLabel = OUT_LABEL[state.outcome];
  return [
    {
      leftLabel: `Origin · ${d.chip}`,
      leftHead: d.title,
      leftBody: d.body,
      facts: [
        ["action", d.action, "mono"],
        ["environment", "production", "mono"],
        ["risk tier", d.tier, "tier"],
        ["requested by", state.origin === "agent" ? "agent_support_v3" : "Dana Kessler", "text"],
      ],
      codeLabel: "What you send",
      codeMeta:
        state.origin === "deploy"
          ? "ci config"
          : state.origin === "slack"
            ? "in channel"
            : "https api",
      code: d.code,
      codeNote:
        "Nothing about approvers or thresholds appears in your code. You describe the action; policy decides the rest.",
      nextLabel: "Evaluate policy",
    },
    {
      leftLabel: "Policy · matched",
      leftHead: d.policy,
      leftBody:
        "Policies live in the console, owned by admins. A request that matches no policy is rejected outright rather than quietly allowed.",
      facts: [
        ["requires", d.requires, "text"],
        ["expires after", "45 min", "mono"],
        ["self-approval", "not allowed", "mono"],
      ],
      codeLabel: "Immediate response",
      codeMeta: "202 accepted",
      code: '202 Accepted\n\n{\n  "id": "req_4471",\n  "status": "pending",\n  "signatures_required": 2,\n  "expires_at": "2026-09-06T10:24:00Z"\n}',
      codeNote:
        "Your call returns in milliseconds with a pending request. The action stays unexecuted either way.",
      nextLabel: "Notify approvers",
    },
    {
      leftLabel: "Approvers · reached",
      leftHead: "On their own devices, not in your app",
      leftBody: "Approvers see the parameters and the risk tier — never who else was asked.",
      phone: true,
      phoneCta: "Hold to approve",
      phoneFoot: "Face ID required · expires in 42m",
      nextLabel: "Sign the decision",
      codeLabel: "While it is pending",
      codeMeta: "your action is blocked",
      code: 'GET /v1/requests/req_4471\n\n{\n  "status": "pending",\n  "signatures_collected": 0,\n  "signatures_required": 2\n}\n\n# No release_token, so your handler\n# has nothing to execute with.',
      codeNote: "There is no approve endpoint. A decision can only come from an enrolled device.",
    },
    {
      leftLabel: "Decision · signed",
      leftHead: `${outLabel} on an attested device`,
      leftBody:
        "Hold to confirm, then biometrics. Quirna stores the signature, the device posture, and a hash of exactly what was shown.",
      phone: true,
      outcomes: true,
      phoneCta:
        state.outcome === "approved"
          ? "Approved · signed 9:47"
          : state.outcome === "rejected"
            ? "Rejected · signed 9:46"
            : "Expired · unanswered",
      phoneFoot:
        state.outcome === "expired"
          ? "The window closed before anyone signed."
          : "Signature recorded with device posture.",
      nextLabel: "Return the result",
      codeLabel: "Signature record",
      codeMeta: "immutable",
      code:
        '{\n  "request": "req_4471",\n  "outcome": "' +
        state.outcome +
        '",\n  "signatures": ' +
        (state.outcome === "approved" ? "2" : "1") +
        ',\n  "device": {\n    "attested": true,\n    "biometric": true\n  },\n  "params_hash": "sha256:7c1a···"\n}',
      codeNote:
        "If your system changes the amount afterwards, the release token no longer matches the hash.",
    },
    {
      leftLabel: `Result · ${outLabel.toLowerCase()}`,
      leftHead:
        state.outcome === "approved" ? "Your system executes, once" : "Your system does nothing",
      leftBody:
        state.outcome === "approved"
          ? "The webhook carries a single-use release token. Quirna never touches your systems — it only tells you that you are now authorized to."
          : "No release token is ever issued, so there is nothing to execute. The attempt is still recorded in full.",
      outcomes: true,
      facts: [
        ["outcome", outLabel, "tier-out"],
        ["record", "kept 24 months", "text"],
        ["export", "s3 · siem · api", "mono"],
      ],
      codeLabel: "Webhook to your app",
      codeMeta: "signed payload",
      code: webhookFor(d.action, state.outcome),
      codeNote: "Same shape whether the request came from an API, a pipeline, an agent or Slack.",
      nextLabel: "Start over",
    },
  ];
}

// --------------------------------------------------------------- state

const state = {
  origin: "api",
  stage: 0,
  outcome: "approved",
  joined: false,
  sending: false,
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

function renderOrigins() {
  $("origins").innerHTML = ORIGIN_ORDER.map(
    (key) =>
      `<button type="button" class="chip${state.origin === key ? " on" : ""}" data-action="origin" data-origin="${key}">${esc(ORIGINS[key].label)}</button>`,
  ).join("");
}

function renderStages() {
  $("stages").innerHTML = STAGES.map(([n, label], i) => {
    const cls = i === state.stage ? " on" : i < state.stage ? " done" : "";
    return `<button type="button" class="stage${cls}" data-action="stage" data-stage="${i}">
      <div class="stage-top"><span class="stage-dot"></span><span class="stage-n">${n}</span></div>
      <div class="stage-label">${esc(label)}</div>
    </button>`;
  }).join("");
  // On narrow screens the strip scrolls sideways; keep the current stage in view.
  const strip = $("stages");
  if (strip.scrollWidth > strip.clientWidth) {
    strip.querySelector(".stage.on")?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }
}

function factInk(kind, tier) {
  if (kind === "tier") return tierInk(tier);
  if (kind === "tier-out") return outcomeInk(state.outcome);
  return "var(--ink)";
}

function renderPanes() {
  const d = ORIGINS[state.origin] ?? ORIGINS.api;
  const st = stageData(state)[state.stage];

  let left = `<div class="pane-label">${esc(st.leftLabel)}</div>
    <div class="pane-head">${esc(st.leftHead)}</div>
    <div class="pane-body">${esc(st.leftBody)}</div>`;

  if (st.facts) {
    left += `<div class="facts">${st.facts
      .map(
        ([k, v, kind]) =>
          `<div class="fact"><span class="k">${esc(k)}</span><span class="v ${kind}" style="color:${factInk(kind, d.tier)}">${esc(v)}</span></div>`,
      )
      .join("")}</div>`;
  }

  if (st.phone) {
    const ctaClass = state.stage >= 3 ? ` ${state.outcome}` : "";
    left += `<div class="mini-wrap"><div class="mini"><div class="mini-screen">
      <div class="tier">
        <span class="dot" style="background:${tierInk(d.tier)}"></span>
        <span class="name" style="color:${tierInk(d.tier)}">${esc(d.tier)}</span>
        <span class="exp">expires 10:24</span>
      </div>
      <div class="mini-title">${esc(d.title)}</div>
      <div class="mini-sub">${esc(d.sub)}</div>
      <div class="rule"></div>
      <div class="rows">${d.rows
        .map(
          ([k, v]) =>
            `<div class="row"><span class="k">${esc(k)}</span><span class="v">${esc(v)}</span></div>`,
        )
        .join("")}</div>
      <div class="mini-cta${ctaClass}">${esc(st.phoneCta)}</div>
      <div class="mini-foot">${esc(st.phoneFoot)}</div>
    </div></div></div>`;
  }

  if (st.outcomes) {
    left += `<div class="outcomes">
      <div class="pane-label">Try the other endings</div>
      <div class="outcome-chips">${OUTCOMES.map(
        ([key, label, dot]) =>
          `<button type="button" class="ochip${state.outcome === key ? " on" : ""}" data-action="outcome" data-outcome="${key}"><span class="dot" style="background:${dot}"></span>${esc(label)}</button>`,
      ).join("")}</div>
    </div>`;
  }

  $("pane-left").innerHTML = left;
  $("next-label").textContent = st.nextLabel;
  $("counter").textContent = `step ${state.stage + 1} of 5`;

  $("pane-right").innerHTML = `<div class="code-head">
      <span class="code-label">${esc(st.codeLabel)}</span>
      <span class="code-meta">${esc(st.codeMeta)}</span>
    </div>
    <pre class="code">${esc(st.code)}</pre>
    <div class="code-note">${esc(st.codeNote)}</div>`;
}

function renderWalkthrough() {
  renderOrigins();
  renderStages();
  renderPanes();
}

function renderGets() {
  const grid = $("gets");
  grid.insertAdjacentHTML(
    "beforeend",
    GETS.map(
      ([before, beforeBody, after, afterBody]) =>
        `<div class="td"><div class="t">${esc(before)}</div><div class="b">${esc(beforeBody)}</div></div>
         <div class="td with"><div class="t">${esc(after)}</div><div class="b">${esc(afterBody)}</div></div>`,
    ).join(""),
  );
}

function renderWaitlist() {
  $("joined").hidden = !state.joined;
  $("join-form").hidden = state.joined;
  $("join-btn").disabled = state.sending;
}

// --------------------------------------------------------------- toast

let toastTimer = 0;
function flash(text) {
  const toast = $("toast");
  clearTimeout(toastTimer);
  toast.textContent = text;
  toast.hidden = false;
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 2200);
}

// ------------------------------------------------------- hero hold

const hold = {
  pct: 0,
  done: false,
  timer: 0,
  reset: 0,
};

function paintHold() {
  $("hero-hold-fill").style.width = `${hold.pct}%`;
  $("hero-hold").classList.toggle("done", hold.done);
  $("hero-hold-label").textContent = hold.done ? "Approved ✓" : "Hold to approve";
  $("hero-hold-foot").textContent = hold.done ? "Signature recorded." : "Face ID required";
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
    hold.pct = Math.min(100, hold.pct + 4);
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

// ------------------------------------------------------------ waitlist

async function join() {
  if (state.sending) return;
  const name = $("wl-name").value.trim();
  const email = $("wl-email").value.trim();
  const company = $("wl-company").value.trim();
  if (!/.+@.+\..+/.test(email)) return flash("An email we can actually reach you at, please");

  state.sending = true;
  renderWaitlist();
  try {
    const res = await fetch(`${API}/v1/waitlist`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, email, company, source: "site" }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || `HTTP ${res.status}`);
    }
    state.joined = true;
  } catch (err) {
    flash(
      err instanceof TypeError
        ? "Could not reach us — email hello@quirna.com instead"
        : String(err.message || err),
    );
  } finally {
    state.sending = false;
    renderWaitlist();
  }
}

function resetJoin() {
  state.joined = false;
  $("wl-email").value = "";
  renderWaitlist();
  $("wl-email").focus();
}

// -------------------------------------------------------------- events

function scrollToWaitlist() {
  const el = $("waitlist");
  if (!el) return;
  window.scrollTo({
    top: el.getBoundingClientRect().top + window.scrollY - 24,
    behavior: "smooth",
  });
}

document.addEventListener("click", (event) => {
  const target = event.target.closest("[data-action]");
  if (!target) return;
  const action = target.dataset.action;

  if (action === "home") {
    event.preventDefault();
    window.scrollTo({ top: 0, behavior: "smooth" });
  } else if (action === "access") {
    scrollToWaitlist();
  } else if (action === "origin") {
    state.origin = target.dataset.origin;
    state.stage = 0;
    renderWalkthrough();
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
  } else if (action === "reset") {
    resetJoin();
  }
});

$("join-form").addEventListener("submit", (event) => {
  event.preventDefault();
  void join();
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

// ---------------------------------------------------------------- boot

renderWalkthrough();
renderGets();
renderWaitlist();
