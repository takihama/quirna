/* The create/edit dialog for all four record types: what it opens with,
   the fields it draws, and what it sends on submit. */

import { api } from "./api.js";
import { OPS, ROLES, TIERS } from "./config.js";
import { environments, groupNameOf, store } from "./store.js";
import {
  attr,
  envPhrase,
  esc,
  expiryLabel,
  expiryOptions,
  label,
  ruleText,
  sdkSnippet,
  tierClass,
} from "./ui.js";

export function openModal(kind, editId = null) {
  const o = store.overview ?? {};
  store.openField = null;
  store.pickerQuery = "";
  store.rowMenu = null;
  store.modal = { kind, editId };
  if (kind === "invite") {
    const u = editId ? (o.users ?? []).find((x) => x.id === editId) : null;
    store.form = {
      name: u?.name ?? "",
      email: u?.email ?? "",
      role: u?.role ?? "approver",
      groups: u?.group_ids?.slice() ?? [],
    };
  } else if (kind === "system") {
    const s = editId ? (o.systems ?? []).find((x) => x.id === editId) : null;
    store.form = {
      name: s?.name ?? "",
      identifier: s?.identifier ?? "",
      environment: s?.environment ?? environments()[0] ?? "",
      kinds: s?.kinds?.slice() ?? [],
    };
  } else if (kind === "default-policy") {
    const d = o.defaultPolicy ?? {};
    store.form = {
      tier: d.tier ?? "routine",
      group_id: d.group_id ?? (o.groups ?? [])[0]?.id ?? "",
      n: d.required_approvals ?? 1,
      requester_can_approve: d.requester_can_approve === 1 || d.requester_can_approve === true,
      timeout: d.timeout_seconds ?? 14400,
    };
  } else if (kind === "webhook") {
    store.form = { label: "", url: "" };
  } else if (kind === "owner") {
    store.form = { to: ownerCandidates()[0]?.[0] ?? "" };
  } else if (kind === "group") {
    const g = editId ? (o.groups ?? []).find((x) => x.id === editId) : null;
    store.form = { name: g?.name ?? "", purpose: g?.purpose ?? "" };
  } else {
    const p = editId ? (o.kindPolicies ?? []).find((x) => x.id === editId) : null;
    const firstGroup = (o.groups ?? [])[0]?.id;
    store.form = {
      name: p?.name ?? "",
      kind: p?.kind ?? "",
      tier: p?.tier ?? "elevated",
      environment: p ? p.environment : (environments()[0] ?? ""),
      subject: p?.condition?.subject ?? "",
      op: p?.condition?.op ?? "always",
      value: p?.condition?.value ?? "",
      timeout: p ? p.timeout_seconds : (o.settings?.default_expiry_seconds ?? 2700),
      paths: p
        ? p.paths.map((path) => path.map((l) => ({ group_id: l.group_id, n: l.n })))
        : firstGroup
          ? [[{ group_id: firstGroup, n: 1 }]]
          : [[]],
    };
  }
  // A fresh dialog always mounts from scratch (title, width, entrance animation).
  document.getElementById("modal-host")?.replaceChildren();
  renderModal();
}

/** Who the owner may hand the org to: every other Org admin (ADR-0028). */
export function ownerCandidates() {
  const o = store.overview ?? {};
  return (o.users ?? [])
    .filter((u) => u.role === "admin" && u.id !== o.me?.id)
    .map((u) => [u.id, u.name || u.email, u.email]);
}

export function closeModal() {
  store.modal = null;
  store.openField = null;
  store.pickerQuery = "";
  renderModal();
}

export function fieldLabel(l, hint = "") {
  return `<div class="field-label"><div class="l">${esc(l)}</div>${hint ? `<div class="h">${esc(hint)}</div>` : ""}</div>`;
}

export function inputField(key, l, placeholder, opts = {}) {
  const f = store.form;
  return `<div>${fieldLabel(l, opts.hint)}<div class="input"><input data-bind="${key}" class="${opts.mono ? "mono" : ""}" placeholder="${esc(placeholder)}" value="${esc(f[key] ?? "")}" ${opts.disabled ? "disabled" : ""} /></div></div>`;
}

export function selectField(key, l, options, opts = {}) {
  const f = store.form;
  const open = store.openField === key;
  const current = options.find(([v]) => String(v) === String(f[key]));
  const dot = opts.tinted
    ? `<span class="dot ${tierClass(f[key])}" style="background:currentColor"></span>`
    : "";
  return `<div>${fieldLabel(l, opts.hint)}
    <div class="select">
      <button type="button" class="select-btn ${open ? "is-open" : ""}" data-act="field-open" data-arg="${esc(key)}">${dot}<span class="v">${esc(current?.[1] ?? String(f[key] ?? ""))}</span><span class="c">▾</span></button>
      ${
        open
          ? `<div class="dropdown">${options
              .map(
                ([v, text, meta]) =>
                  `<button type="button" class="option ${String(v) === String(f[key]) ? "is-active" : ""}" data-act="field-pick" data-arg="${attr({ key, value: v })}">${opts.tinted ? `<span class="dot ${tierClass(v)}" style="background:currentColor"></span>` : ""}<span class="v">${esc(text)}</span>${meta ? `<span class="m">${esc(meta)}</span>` : ""}</button>`,
              )
              .join("")}</div>`
          : ""
      }
    </div></div>`;
}

export function pickerField(key, l, options, addLabel, searchHint) {
  const chosen = store.form[key] ?? [];
  const open = store.openField === key;
  const q = store.pickerQuery.trim().toLowerCase();
  const results = options.filter((o) => !q || o.label.toLowerCase().includes(q));
  const nameOf = (v) => options.find((o) => o.value === v)?.label ?? v;
  return `<div>${fieldLabel(l)}
    <div class="picker">
      <div class="picker-chips">
        ${chosen.map((v) => `<button type="button" class="pchip" data-act="picker-toggle" data-arg="${attr({ key, value: v })}">${esc(nameOf(v))}<span>×</span></button>`).join("")}
        <button type="button" class="dashed" data-act="field-open" data-arg="${esc(key)}">${chosen.length ? "+ Add" : esc(addLabel)}</button>
      </div>
      ${
        open
          ? `<div class="picker-panel">
              <label class="picker-search"><input data-picker-search placeholder="${esc(searchHint)}" value="${esc(store.pickerQuery)}" /></label>
              <div class="picker-list">${pickerListHtml(key, results, chosen)}</div>
            </div>`
          : ""
      }
    </div></div>`;
}

export function pickerListHtml(key, results, chosen) {
  if (!results.length) return `<div class="no-match">No matches</div>`;
  return results
    .map((o) => {
      const on = chosen.includes(o.value);
      return `<button type="button" class="option" data-act="picker-toggle" data-arg="${attr({ key, value: o.value })}"><span class="check ${on ? "on" : ""}">${on ? "✓" : ""}</span><span class="v">${esc(o.label)}</span><span class="m">${esc(o.meta ?? "")}</span></button>`;
    })
    .join("");
}

export function groupOptions() {
  return (store.overview?.groups ?? []).map((g) => ({
    value: g.id,
    label: g.name,
    meta: `${g.member_count} member${g.member_count === 1 ? "" : "s"}`,
  }));
}

export function kindOptions() {
  const kinds = [...new Set((store.overview?.kindPolicies ?? []).map((p) => p.kind))];
  return kinds.map((k) => ({
    value: k,
    label: k,
    meta: (store.overview?.kindPolicies ?? []).find((p) => p.kind === k)?.name ?? "",
  }));
}

/**
 * Kind policies left on the plan, or null when the plan has no limit. The
 * API enforces this (plans.ts); the Console just stops asking for a form it
 * knows will be refused.
 */
export function policiesLeft() {
  const m = store.overview?.usage?.policies;
  if (!m || m.limit === null || m.limit === undefined) return null;
  return Math.max(0, m.limit - m.used);
}

export function ruleField() {
  const f = store.form;
  // `always` needs human approval whatever the request carries, so the
  // condition is never read (see conditionRequiresApproval).
  const off = f.op === "always";
  // `disabled` alone only dims typed text, and these two are usually empty —
  // the frame has to say it as well.
  const unused = off ? " disabled" : "";
  const frame = off ? "input is-off" : "input";
  return `<div>${fieldLabel("Require approval when")}
    <div class="rule">
      <div class="${frame}"><input data-bind="subject" placeholder="amount" value="${esc(f.subject)}"${unused} /></div>
      <div class="ops">${OPS.map(([v, t]) => `<button type="button" class="${f.op === v ? "is-active" : ""}" data-act="op" data-arg="${v}">${esc(t)}</button>`).join("")}</div>
      <div class="${frame} short"><input data-bind="value" placeholder="value" value="${esc(f.value)}"${unused} /></div>
    </div></div>`;
}

export function quorumField() {
  const f = store.form;
  const opts = groupOptions();
  const q = store.pickerQuery.trim().toLowerCase();
  return `<div>${fieldLabel("Approvals required", "any one combination is enough to approve")}
    <div class="quorum">
      ${f.paths
        .map((path, pi) => {
          const open = store.openField === `path.${pi}`;
          const available = opts
            .filter((o) => !path.some((l) => l.group_id === o.value))
            .filter((o) => !q || o.label.toLowerCase().includes(q));
          return `<div class="path">
            <div class="path-head"><div class="path-label">${pi === 0 ? "If" : "Or if"}</div>${f.paths.length > 1 ? `<button type="button" class="path-remove" data-act="path-remove" data-arg="${pi}">Remove</button>` : ""}</div>
            <div class="path-lines">
              ${path
                .map(
                  (l, li) => `<div class="line">
                    <div class="joiner">${li === 0 ? "" : "and"}</div>
                    <div class="stepper"><button type="button" data-act="line-n" data-arg="${attr({ pi, li, d: -1 })}">−</button><b>${esc(String(l.n))}</b><button type="button" data-act="line-n" data-arg="${attr({ pi, li, d: 1 })}">+</button></div>
                    <div class="of">of</div>
                    <div class="line-group">${esc(groupNameOf(l.group_id))}</div>
                    <button type="button" class="line-x" data-act="line-remove" data-arg="${attr({ pi, li })}">×</button>
                  </div>`,
                )
                .join("")}
              <div class="path-add">
                <button type="button" class="dashed" data-act="field-open" data-arg="path.${pi}">+ And a group</button>
                ${
                  open
                    ? `<div class="picker-panel float">
                        <label class="picker-search"><input data-picker-search placeholder="Search groups" value="${esc(store.pickerQuery)}" /></label>
                        <div class="picker-list">${
                          available.length
                            ? available
                                .map(
                                  (o) =>
                                    `<button type="button" class="option" data-act="line-add" data-arg="${attr({ pi, group_id: o.value })}"><span class="v">${esc(o.label)}</span><span class="m">${esc(o.meta)}</span></button>`,
                                )
                                .join("")
                            : `<div class="no-match">No matches</div>`
                        }</div>
                      </div>`
                    : ""
                }
              </div>
            </div>
          </div>`;
        })
        .join("")}
      <button type="button" class="dashed" data-act="path-add">+ Or another combination</button>
    </div></div>`;
}

export function policyPreview() {
  const f = store.form;
  const subj = f.subject || "any parameter";
  const cond = f.op === "always" ? "every time" : `${subj} ${label(OPS, f.op)} ${f.value || "…"}`;
  return `Approve ${f.kind || "this action"} in ${envPhrase(f.environment)} when ${cond} — requires ${ruleText(f.paths, groupNameOf)}, expiring after ${expiryLabel(f.timeout).toLowerCase()}.`;
}

export function modalSpec() {
  const m = store.modal;
  const editing = Boolean(m.editId);
  if (m.kind === "invite") {
    return {
      width: "",
      title: editing ? "Edit person" : "Invite a person",
      fields: [
        inputField("name", "Full name", "Alice Nakamura"),
        inputField("email", "Work email", "alice@northwind.io", { mono: true, disabled: editing }),
        selectField("role", "Role", ROLES),
        pickerField("groups", "Groups", groupOptions(), "+ Add group", "Search groups"),
      ],
      note: editing ? "" : "Can approve once a device is enrolled.",
      submit: editing ? "Save person" : "Send invitation",
    };
  }
  if (m.kind === "system") {
    const envs = environments().map((e) => [e, e]);
    return {
      width: "",
      title: editing ? "Edit system" : "Register a system",
      fields: [
        inputField("name", "System name", "Treasury Agent"),
        inputField("identifier", "Identifier", "treasury-agent@northwind", { mono: true }),
        selectField("environment", "Environment", envs),
        pickerField("kinds", "May request", kindOptions(), "+ Any action", "Search actions"),
      ],
      note: editing ? "" : "One signing key, shown once.",
      submit: editing ? "Save system" : "Register system",
    };
  }
  if (m.kind === "webhook") {
    return {
      width: "",
      title: "New endpoint",
      fields: [
        inputField("label", "Name", "Treasury ledger sync"),
        inputField("url", "URL", "https://hooks.northwind.io/quirna", {
          mono: true,
          hint: "https only",
        }),
      ],
      note: "This path or below, same host. Signed deliveries.",
      submit: "Add endpoint",
    };
  }
  if (m.kind === "owner") {
    const candidates = ownerCandidates();
    return {
      width: "w520",
      title: "Transfer ownership",
      fields: candidates.length
        ? [selectField("to", "New owner", candidates)]
        : [
            `<div class="modal-empty">Only another Org admin can own the organization. Make someone an Org admin first, from Users.</div>`,
          ],
      note: "You stay an Org admin. Billing and closing the organization move to them.",
      submit: "Transfer ownership",
    };
  }
  if (m.kind === "group") {
    return {
      width: "w520",
      title: editing ? "Edit group" : "New group",
      fields: [
        inputField("name", "Group name", "Treasury Admins"),
        inputField("purpose", "Purpose", "Signs treasury movements"),
      ],
      note: "",
      submit: editing ? "Save group" : "Create group",
    };
  }
  if (m.kind === "default-policy") {
    const f = store.form;
    const groups = (store.overview?.groups ?? []).map((g) => [g.id, g.name]);
    const counts = [1, 2, 3, 4, 5].map((n) => [n, String(n)]);
    return {
      width: "w520",
      title: "Edit default policy",
      fields: [
        selectField("tier", "Risk tier", TIERS, {
          tinted: true,
          hint: "how the request is presented on device",
        }),
        selectField("group_id", "Approver group", groups),
        selectField("n", "Approvals required", counts),
        selectField("timeout", "Expires after", expiryOptions(f.timeout)),
      ],
      note: "Applies to any action no other policy matches. It can't be deleted.",
      submit: "Save policy",
    };
  }
  const envs = [...environments().map((e) => [e, e]), ["", "All"]];
  return {
    width: "w640",
    title: editing ? "Edit policy" : "New policy",
    fields: [
      inputField("name", "Policy name", "Large Withdrawal"),
      inputField("kind", "Action", "treasury.withdraw", {
        mono: true,
        hint: "the exact operation this governs",
      }),
      selectField("tier", "Risk tier", TIERS, {
        tinted: true,
        hint: "how the request is presented on device",
      }),
      selectField("environment", "Environment", envs),
      ruleField(),
      selectField("timeout", "Expires after", expiryOptions(store.form.timeout)),
      quorumField(),
    ],
    preview: policyPreview(),
    note: "",
    banner:
      !editing && policiesLeft() === 0
        ? `${planName()} is limited to ${store.overview.usage.policies.limit} policies. Upgrade to Team for unlimited.`
        : "",
    blocked: !editing && policiesLeft() === 0,
    submit: editing ? "Save policy" : "Create policy",
  };
}

function planName() {
  return store.overview?.plan?.effective === "team" ? "Team" : "Free";
}

export function renderModal() {
  const host = document.getElementById("modal-host");
  if (!host) return;
  if (!store.modal) {
    host.innerHTML = "";
    return;
  }
  const spec = modalSpec();
  const bodyHtml = `${spec.fields.join("")}
        ${spec.preview !== undefined ? `<div class="preview"><div class="l">Reads as</div><div class="t" id="preview">${esc(spec.preview)}</div></div>` : ""}`;
  // A field change (select, picker, stepper) re-renders only the body, in
  // place: replacing the whole overlay replays its entrance animation and
  // resets the scroll, which reads as the page refreshing.
  const existing = host.querySelector(".modal");
  const body = document.getElementById("modal-body");
  if (existing && body) {
    const scrollTop = body.scrollTop;
    body.innerHTML = bodyHtml;
    body.scrollTop = scrollTop;
    const submit = host.querySelector('[data-act="modal-submit"]');
    if (submit) submit.disabled = store.busy || Boolean(spec.blocked);
    host.querySelector("[data-picker-search]")?.focus();
    return;
  }
  host.innerHTML = `<div class="overlay">
    <div class="overlay-bg" data-act="modal-close"></div>
    <div class="modal ${spec.width}">
      <div class="modal-head"><div class="modal-title">${esc(spec.title)}</div></div>
      <div class="modal-body" id="modal-body">
        ${spec.banner ? `<div class="plan-notice is-danger" role="status"><span class="dot"></span><span>${esc(spec.banner)}</span></div>` : ""}
        ${bodyHtml}
      </div>
      <div class="modal-foot">
        <div class="modal-note">${esc(spec.note)}</div>
        <button type="button" class="btn-ghost" data-act="modal-close">Cancel</button>
        <button type="button" class="btn-fill" data-act="modal-submit" ${store.busy || spec.blocked ? "disabled" : ""}>${esc(spec.submit)}</button>
      </div>
    </div>
  </div>`;
  host.querySelector("[data-picker-search]")?.focus();
}

export function refreshPreview() {
  const el = document.getElementById("preview");
  if (el && store.modal?.kind === "policy") el.textContent = policyPreview();
}

export async function submitModal() {
  const m = store.modal;
  const f = store.form;
  const editing = Boolean(m.editId);
  if (m.kind === "invite") {
    if (!f.name.trim()) throw new Error("Enter a name");
    if (!editing && !f.email.trim()) throw new Error("Enter an email");
    if (editing) {
      await api(`/v1/dashboard/users/${m.editId}`, {
        method: "PATCH",
        body: JSON.stringify({ name: f.name.trim(), role: f.role, group_ids: f.groups }),
      });
    } else {
      await api("/v1/dashboard/invites", {
        method: "POST",
        body: JSON.stringify({
          name: f.name.trim(),
          email: f.email.trim().toLowerCase(),
          role: f.role,
          group_ids: f.groups,
        }),
      });
    }
    return editing ? `Saved ${f.name.trim()}` : "Invitation sent";
  }
  if (m.kind === "system") {
    if (!f.name.trim()) throw new Error("Enter a system name");
    const body = {
      name: f.name.trim(),
      identifier: f.identifier.trim(),
      environment: f.environment,
      kinds: f.kinds,
    };
    if (editing) {
      await api(`/v1/dashboard/systems/${m.editId}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      return `Saved ${body.name}`;
    }
    const created = await api("/v1/dashboard/systems", {
      method: "POST",
      body: JSON.stringify(body),
    });
    // A system that may request anything still gets a real `kind`: one this
    // org already has a policy for, so the sample lands somewhere.
    store.secret = {
      title: `Signing key for ${body.name}`,
      body: "Shown once. Put it in the system's QUIRNA_API_KEY; rotate it from the row menu if it leaks.",
      token: created.token,
      snippet: sdkSnippet({
        identifier: body.identifier,
        environment: body.environment,
        kind: body.kinds[0] ?? kindOptions()[0]?.value,
      }),
    };
    return "System registered";
  }
  if (m.kind === "webhook") {
    if (!f.url.trim()) throw new Error("Enter the endpoint URL");
    await api("/v1/dashboard/allowlist", {
      method: "POST",
      body: JSON.stringify({ url_prefix: f.url.trim(), label: f.label.trim() }),
    });
    return "Endpoint allowlisted";
  }
  if (m.kind === "owner") {
    if (!f.to) throw new Error("Make someone else an Org admin first");
    await api("/v1/dashboard/org/owner", {
      method: "POST",
      body: JSON.stringify({ user_id: f.to }),
    });
    const name = ownerCandidates().find(([id]) => id === f.to)?.[1] ?? "them";
    // Billing is no longer ours to show.
    if (store.area === "billing") store.area = "settings";
    return `${name} owns the organization now`;
  }
  if (m.kind === "group") {
    if (!f.name.trim()) throw new Error("Enter a group name");
    if (editing) {
      await api(`/v1/dashboard/groups/${m.editId}`, {
        method: "PATCH",
        body: JSON.stringify({ name: f.name.trim(), purpose: f.purpose.trim() }),
      });
      return `Saved ${f.name.trim()}`;
    }
    await api("/v1/dashboard/groups", {
      method: "POST",
      body: JSON.stringify({ name: f.name.trim(), purpose: f.purpose.trim() }),
    });
    return "Group created";
  }
  if (m.kind === "default-policy") {
    if (!f.group_id) throw new Error("Pick an approver group");
    await api("/v1/dashboard/policies/default", {
      method: "POST",
      body: JSON.stringify({
        group_id: f.group_id,
        required_approvals: Number(f.n),
        requester_can_approve: f.requester_can_approve,
        timeout_seconds: Number(f.timeout),
        tier: f.tier,
      }),
    });
    return "Saved default policy";
  }
  // policy
  if (!f.name.trim()) throw new Error("Enter a policy name");
  if (!f.kind.trim()) throw new Error("Enter the action this policy governs");
  const paths = f.paths.filter((p) => p.length);
  if (!paths.length) throw new Error("Add at least one approver group");
  const body = {
    name: f.name.trim(),
    kind: f.kind.trim(),
    tier: f.tier,
    environment: f.environment,
    timeout_seconds: Number(f.timeout),
    condition: { subject: f.subject.trim(), op: f.op, value: f.value.trim() },
    paths,
  };
  if (editing) {
    await api(`/v1/dashboard/policies/${m.editId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
    return `Saved ${body.name}`;
  }
  await api("/v1/dashboard/policies/kind", { method: "POST", body: JSON.stringify(body) });
  return `Created ${body.name}`;
}
