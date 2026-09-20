/* The header (title, CTA, tabs, search) and the one table that renders all
   four areas — which columns and rows it builds is the only thing that
   changes between them. */

import { ROLES, TIERS } from "./config.js";
import { OUTCOME_TABS, recordRowHtml, recordRowsFor, stamp } from "./render-record.js";
import { canExport, canWrite, isAdmin, isOwner, store } from "./store.js";
import {
  esc,
  expiryLabel,
  initials,
  label,
  slug,
  tagOf,
  tierClass,
  triggerText,
  when,
} from "./ui.js";

/**
 * The pending-deletion banner (ADR-0025). Rides on every page rather than
 * living in Settings, because the whole point of the thirty days is that
 * somebody notices before day 31. The organization's deletion outranks a
 * personal one: if the org goes, so does the account.
 */
export function deletionNoticeHtml() {
  const d = store.overview?.deletion;
  if (!d) return "";
  const pending = d.organization ?? d.account;
  if (!pending) return "";
  const org = Boolean(d.organization);
  const what = org ? "This organization" : "Your account";
  const message = pending.confirmed
    ? `${what} is scheduled to be deleted on ${fullDate(pending.delete_after)}.`
    : `${what} has a deletion waiting to be confirmed — check the email we sent you. Nothing is scheduled until you do.`;
  return `<div class="plan-notice is-danger" role="status">
    <span class="dot"></span><span>${esc(message)}</span>
    <button type="button" class="plan-notice-link" data-act="deletion-cancel" data-arg="${org ? "org" : "account"}">Cancel deletion</button>
  </div>`;
}

function fullDate(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

export function pageMeta() {
  const people = store.tab === "People";
  switch (store.area) {
    case "record":
      return {
        title: "Record",
        sub: "Every request ends the same way: written down.",
        cta: "Export",
        outline: true,
        searchHint: "Search by ID, action or person",
        tools: true,
      };
    case "account":
      return {
        title: "Your account",
        sub: "Only affects you.",
        cta: "",
        searchHint: "",
        tools: false,
      };
    case "policies":
      return {
        title: "Policies",
        sub: "When an action needs a person, and who counts.",
        cta: "New policy",
        searchHint: "Search policies",
        tools: true,
      };
    case "groups":
      return {
        title: "Groups",
        sub: "Who a policy can ask.",
        cta: "New group",
        searchHint: "Search groups",
        tools: true,
      };
    case "users":
      return {
        title: "Users",
        sub: "People who sign, and the systems allowed to ask.",
        cta: people ? "Invite person" : "Register system",
        searchHint: people ? "Search people" : "Search systems",
        tools: true,
      };
    case "webhooks":
      return {
        title: "Webhooks",
        sub: "Where Quirna may send signed decisions. A request’s callback_url has to fall under one of these.",
        cta: "New endpoint",
        searchHint: "Search endpoints",
        tools: true,
      };
    case "billing":
      return {
        title: "Billing",
        sub: "Your plan, what it costs, and where the invoices are.",
        cta: "",
        tools: false,
      };
    default:
      return {
        title: "Organization settings",
        sub: "Org admins only. Every change here is written to the record.",
        cta: "",
        tools: false,
      };
  }
}

/** "2 of 2 used" beside New policy, so the limit is known before the form. */
function ctaCountHtml() {
  if (store.area !== "policies") return "";
  const m = store.overview?.usage?.policies;
  if (!m || m.limit === null || m.limit === undefined) return "";
  return `<span class="head-count">${m.used} of ${m.limit} used</span>`;
}

export function headerHtml() {
  const meta = pageMeta();
  const showCta =
    Boolean(meta.cta) && (store.area === "record" ? canExport() : canWrite(store.area, store.tab));
  const record = store.area === "record";
  const tabs = record ? OUTCOME_TABS : store.area === "users" ? ["People", "Systems"] : [];
  const current = record ? store.outcomeTab : store.tab;
  const tabAct = record ? "outcome" : "tab";
  const notice = store.overview?.planNotice;
  return `<div class="head" id="head">
    ${deletionNoticeHtml()}
    ${
      notice
        ? `<div class="plan-notice" role="status"><span class="dot"></span><span>${esc(notice.message)}</span>${
            store.area !== "billing" && isOwner()
              ? `<button type="button" class="plan-notice-link" data-act="nav" data-arg="billing">Open Billing</button>`
              : ""
          }</div>`
        : ""
    }
    <div class="head-row">
      <div><div class="title">${esc(meta.title)}</div><div class="sub">${esc(meta.sub)}</div></div>
      ${showCta ? `<div class="head-cta">${ctaCountHtml()}<button type="button" class="${meta.outline ? "btn-outline" : "btn-solid"}" data-act="cta">${esc(meta.cta)}</button></div>` : ""}
    </div>
    ${
      meta.tools
        ? `<div class="tools">
            ${tabs.length ? `<div class="seg">${tabs.map((t) => `<button type="button" class="${current === t ? "is-active" : ""}" data-act="${tabAct}" data-arg="${t}">${t}</button>`).join("")}</div>` : ""}
            <label class="search"><input id="query" placeholder="${esc(meta.searchHint)}" value="${esc(store.query)}" /></label>
          </div>`
        : ""
    }
  </div>`;
}

/* ---------------------------------------------------------- tables */

/**
 * The org's catch-all (ADR-0026) drawn as the last Policy row, so a fresh
 * org doesn't read as having none. `id: "default"` is reserved: it edits
 * through its own dialog and can't be deleted.
 */
function defaultPolicyRow(o) {
  const d = o.defaultPolicy;
  if (!d) return [];
  const groupName = (o.groups ?? []).find((g) => g.id === d.group_id)?.name ?? "—";
  return [
    {
      id: "default",
      isDefault: true,
      name: "Default policy",
      kind: "any other action",
      tier: d.tier,
      timeout_seconds: d.timeout_seconds,
      paths: [[{ group_id: d.group_id, n: d.required_approvals, group_name: groupName }]],
    },
  ];
}

export function rowsFor() {
  const o = store.overview ?? {};
  const q = store.query.trim().toLowerCase();
  const hit = (...parts) => !q || parts.join(" ").toLowerCase().includes(q);
  if (store.area === "record") return recordRowsFor();
  if (store.area === "webhooks") {
    const all = o.allowlist ?? [];
    const list = all.filter((w) => hit(w.label, w.url_prefix));
    return {
      list,
      count: `${list.length} of ${all.length} endpoint${all.length === 1 ? "" : "s"}`,
      empty: `No endpoints match “${store.query}”`,
      none: "No endpoints yet. Until there is one, requests cannot ask for a webhook — they can still wait on the API.",
    };
  }
  if (store.area === "policies") {
    const all = [...(o.kindPolicies ?? []), ...defaultPolicyRow(o)];
    const list = all.filter((p) =>
      hit(
        p.name,
        p.kind,
        p.environment,
        p.paths
          .flat()
          .map((l) => l.group_name)
          .join(" "),
      ),
    );
    return {
      list,
      count: `${list.length} of ${all.length} policies`,
      empty: `No policies match “${store.query}”`,
      none: "No policies yet. Create one to decide who approves what.",
    };
  }
  if (store.area === "groups") {
    const all = o.groups ?? [];
    const list = all.filter((g) => hit(g.name, g.purpose));
    return {
      list,
      count: `${list.length} of ${all.length} groups`,
      empty: `No groups match “${store.query}”`,
      none: "No groups yet.",
    };
  }
  if (store.tab === "People") {
    const all = o.users ?? [];
    const list = all.filter((u) => hit(u.name, u.email, label(ROLES, u.role)));
    return {
      list,
      count: `${list.length} of ${all.length} people`,
      empty: `No people match “${store.query}”`,
      none: "No people yet.",
    };
  }
  const all = o.systems ?? [];
  const list = all.filter((s) => hit(s.name, s.identifier, s.environment));
  return {
    list,
    count: `${list.length} of ${all.length} systems`,
    empty: `No systems match “${store.query}”`,
    none: isAdmin()
      ? "No systems yet. Register one to get a signing key."
      : "Only org admins can see systems.",
  };
}

export function col(label, w, extra = "") {
  const style = w === "auto" ? `flex:1;min-width:${extra || "0"}` : `width:${w};flex:none`;
  return { label, style };
}

export function tableHtml() {
  const o = store.overview ?? {};
  const { list, count, empty, none } = rowsFor();
  let cols = [];
  let rows = [];
  const writable = canWrite(store.area, store.tab);

  if (store.area === "record") {
    cols = [
      col("Request", "270px"),
      col("Outcome", "110px"),
      col("Requested by", "150px"),
      col("Policy", "auto"),
      col("Signatures", "90px"),
      col("When", "130px"),
    ];
    cols[4].style += ";text-align:right";
    cols[5].style += ";text-align:right";
    rows = list.map((a) => ({ id: a.id, cells: recordRowHtml(a) }));
  } else if (store.area === "webhooks") {
    cols = [
      col("Endpoint", "auto", "260px"),
      col("Allowlist", "150px"),
      col("Last delivery", "220px"),
      col("", "44px"),
    ];
    cols[2].style += ";text-align:right";
    rows = list.map((w, i) => ({
      id: w.id,
      cells: [
        `<div class="name">${esc(w.label || w.url_prefix)}</div><div class="name-sub mono">${esc(w.url_prefix)}</div>`,
        `<div class="dot-cell c-body"><span class="dot"></span><span>Allowlisted</span></div>`,
        `<div class="mono-cell right">${esc(deliveryText(w.last_delivery))}</div>`,
        actionsHtml(w.id, writable, [["Remove endpoint", "delete", true]], i, list.length),
      ],
    }));
  } else if (store.area === "policies") {
    cols = [
      col("Policy", "196px"),
      col("Tier", "92px"),
      col("Triggers when", "auto", "190px"),
      col("Requires", "300px"),
      col("Expires", "78px"),
      col("", "44px"),
    ];
    rows = list.map((p, i) => {
      const combos = p.paths
        .filter((path) => path.length)
        .map(
          (path, pi) =>
            `<div class="req-line"><div class="req-prefix">${pi === 0 ? "" : "or"}</div>${path
              .map(
                (l, li) =>
                  `${li ? `<span class="req-plus">+</span>` : ""}<span class="req-part"><b>${esc(String(l.n))}</b><span>${esc(l.group_name)}</span></span>`,
              )
              .join("")}</div>`,
        )
        .join("");
      return {
        id: p.id,
        cells: [
          `<div class="name">${esc(p.name)}</div><div class="name-sub">${esc(p.kind)}</div>`,
          `<div class="dot-cell ${tierClass(p.tier)}"><span class="dot"></span><span>${esc(label(TIERS, p.tier))}</span></div>`,
          `<div class="text">${esc(p.isDefault ? "No other policy matches" : triggerText(p))}</div>`,
          `<div class="req">${combos}</div>`,
          `<div class="text">${esc(expiryLabel(p.timeout_seconds))}</div>`,
          actionsHtml(
            p.id,
            writable,
            p.isDefault
              ? [["Edit policy", "edit"]]
              : [
                  ["Edit policy", "edit"],
                  ["Delete policy", "delete", true],
                ],
            i,
            list.length,
          ),
        ],
      };
    });
  } else if (store.area === "groups") {
    cols = [
      col("Group", "270px"),
      col("Purpose", "auto"),
      col("Members", "110px"),
      col("", "44px"),
    ];
    rows = list.map((g, i) => ({
      id: g.id,
      cells: [
        `<div class="name-cell"><span class="tag">${esc(tagOf(g.name))}</span><div style="min-width:0"><div class="name">${esc(g.name)}</div><div class="name-sub">${esc(slug(g.name))}</div></div></div>`,
        `<div class="text">${esc(g.purpose || "—")}</div>`,
        `<div class="mono-cell right">${esc(`${g.member_count} member${g.member_count === 1 ? "" : "s"}`)}</div>`,
        actionsHtml(
          g.id,
          writable,
          [
            ["Edit group", "edit"],
            ["Delete group", "delete", true],
          ],
          i,
          list.length,
        ),
      ],
    }));
    cols[2].style += ";text-align:right";
  } else if (store.tab === "People") {
    cols = [
      col("Person", "230px"),
      col("Role", "150px"),
      col("Groups", "auto"),
      col("Approval device", "200px"),
      col("Last decision", "104px"),
      col("", "44px"),
    ];
    cols[4].style += ";text-align:right";
    rows = list.map((u, i) => {
      const chips = u.groups?.length
        ? u.groups.map((g) => `<span class="chip">${esc(g.name)}</span>`).join("")
        : `<span class="chip">No groups</span>`;
      const dev = u.device ?? { label: "—", state: "missing" };
      const devClass =
        dev.state === "enrolled" ? "c-body" : dev.state === "cannot_approve" ? "c-muted" : "c-warn";
      const last = u.can_approve ? when(u.last_decision_at) : "—";
      return {
        id: u.id,
        cells: [
          `<div class="name-cell"><span class="tag round">${esc(initials(u.name || u.email))}</span><div style="min-width:0"><div class="name">${esc(u.name || u.email)}</div><div class="name-sub">${esc(u.email)}</div></div></div>`,
          `<div class="text">${esc(label(ROLES, u.role, u.role))}${u.id === o.owner_user_id ? " · Owner" : ""}</div>`,
          `<div class="chips">${chips}</div>`,
          `<div class="dot-cell ${devClass}"><span class="dot"></span><span>${esc(dev.label)}</span></div>`,
          `<div class="mono-cell right">${esc(last)}</div>`,
          actionsHtml(
            u.id,
            writable,
            [
              ["Edit person", "edit"],
              ["Re-enroll device", "reenroll"],
              ["Delete person", "delete", true],
            ],
            i,
            list.length,
          ),
        ],
      };
    });
  } else {
    cols = [
      col("System", "236px"),
      col("Environment", "130px"),
      col("May request", "auto"),
      col("Credential", "170px"),
      col("Requests 30d", "104px"),
      col("", "44px"),
    ];
    cols[4].style += ";text-align:right";
    rows = list.map((s, i) => {
      const activeKeys = s.keys.filter((k) => k.status === "active");
      const firstPrefix = activeKeys[0]?.token_prefix ?? s.keys[0]?.token_prefix ?? "";
      const items = [["Edit system", "edit"]];
      if (s.can_rotate) items.push(["Rotate signing key", "rotate"]);
      items.push(["Delete system", "delete", true]);
      return {
        id: s.id,
        cells: [
          `<div class="name-cell"><span class="tag">${esc(initials(s.name) || tagOf(s.name))}</span><div style="min-width:0"><div class="name">${esc(s.name)}</div><div class="name-sub">${esc(s.identifier || firstPrefix)}</div></div></div>`,
          `<div class="text">${esc(s.environment || "All")}</div>`,
          `<div class="chips">${s.kinds.length ? s.kinds.map((k) => `<span class="chip">${esc(k)}</span>`).join("") : `<span class="chip">Any action</span>`}</div>`,
          `<div class="key-stack">${s.keys
            .map((k) => {
              const status =
                k.status === "deprecated" ? "deprecated" : k.rotate_soon ? "rotate soon" : "active";
              const tone =
                k.status === "deprecated" ? "c-muted" : k.rotate_soon ? "c-warn" : "c-body";
              let action = "";
              if (writable && k.status === "active" && activeKeys.length > 1) {
                action = `<button type="button" class="key-action" data-act="key-deprecate" data-arg="${esc(s.id)}:${esc(k.id)}">Deprecate</button>`;
              } else if (writable && k.status === "deprecated") {
                action = `<button type="button" class="key-action" data-act="key-delete" data-arg="${esc(s.id)}:${esc(k.id)}">Delete</button>`;
              }
              return `<div class="dot-cell ${tone}"><span class="dot"></span><span class="dot-label">${esc(k.token_prefix)} · ${status}</span>${action}</div>`;
            })
            .join("")}</div>`,
          `<div class="mono-cell right">${esc(String(s.requests_30d))}</div>`,
          actionsHtml(s.id, writable, items, i, list.length),
        ],
      };
    });
  }

  const foot = `<div class="table-foot"><div>${esc(count)}</div></div>`;
  if (!rows.length) {
    const nothing = store.query || (store.area === "record" && store.outcomeTab !== "All");
    return `<div class="table"><div class="thead">${cols.map((c) => `<div class="th" style="${c.style}">${esc(c.label)}</div>`).join("")}</div></div>
      <div class="empty">${esc(nothing ? empty : none)}</div>`;
  }
  return `<div class="table">
    <div class="thead">${cols.map((c) => `<div class="th" style="${c.style}">${esc(c.label)}</div>`).join("")}</div>
    ${rows
      .map(
        (r) =>
          `<div class="tr ${store.rowMenu === r.id ? "is-open" : ""}" data-act="row" data-arg="${esc(r.id)}">${r.cells
            .map((cell, i) => `<div class="td" style="${cols[i].style}">${cell}</div>`)
            .join("")}</div>`,
      )
      .join("")}
  </div>${foot}`;
}

/** "Today 09:47 · delivered", or "Not yet" before any request used the endpoint. */
function deliveryText(d) {
  if (!d) return "Not yet";
  return `${stamp(d.at)} · ${d.state}`;
}

export function actionsHtml(id, writable, items, idx, total) {
  if (!writable) return "";
  const open = store.rowMenu === id;
  const up = total > 3 && idx >= total - 2;
  return `<div class="actions">
    <button type="button" class="more" data-act="menu" data-arg="${esc(id)}" aria-label="Actions"><i></i><i></i><i></i></button>
    ${
      open
        ? `<div class="scrim" data-act="menu-close"></div>
           <div class="row-menu ${up ? "up" : ""}">${items
             .map(
               ([text, act, danger]) =>
                 `<button type="button" class="menu-item ${danger ? "danger" : ""}" data-act="row-${act}" data-arg="${esc(id)}">${esc(text)}</button>`,
             )
             .join("")}</div>`
        : ""
    }
  </div>`;
}
