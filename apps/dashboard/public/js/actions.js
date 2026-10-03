/* Every `data-act` the markup can carry, in one table, plus the delegated
   listeners that reach it. A render function emits `data-act="nav"`; this is
   where "nav" is answered. Nothing renders here — it mutates the store and
   calls the render functions.

   The listeners live on #root and are attached once: every view is innerHTML
   replaced, so a handler bound to an element would die with its element. */

import { api } from "./api.js";
import { withBusy } from "./busy.js";
import { API } from "./config.js";
import { renderConfirm } from "./confirm.js";
import {
  closeModal,
  groupOptions,
  kindOptions,
  openModal,
  pickerListHtml,
  refreshPreview,
  renderModal,
  submitModal,
} from "./modal.js";
import { renderAll, renderContent, renderMain } from "./render.js";
import { renderPanels } from "./render-panels.js";
import { renderRecordDetail } from "./render-record.js";
import { renderSidebar } from "./render-sidebar.js";
import { loadOverview, loginSubmit, signOutLocal } from "./session.js";
import { applyTheme, canWrite, root, store } from "./store.js";
import { flash } from "./toast.js";
import { attr, esc } from "./ui.js";

export async function reload() {
  await loadOverview();
  renderSidebar();
  renderMain();
  renderRecordDetail();
  renderPanels();
}

export function currentRow(id) {
  const o = store.overview ?? {};
  if (store.area === "policies" && id === "default")
    return { kind: "default-policy", item: o.defaultPolicy };
  if (store.area === "policies")
    return { kind: "policy", item: (o.kindPolicies ?? []).find((x) => x.id === id) };
  if (store.area === "groups")
    return { kind: "group", item: (o.groups ?? []).find((x) => x.id === id) };
  if (store.area === "webhooks") {
    const w = (o.allowlist ?? []).find((x) => x.id === id);
    return { kind: "webhook", item: w && { ...w, name: w.label || w.url_prefix } };
  }
  if (store.tab === "People")
    return { kind: "invite", item: (o.users ?? []).find((x) => x.id === id) };
  return { kind: "system", item: (o.systems ?? []).find((x) => x.id === id) };
}

/** The one confirm every list shares: same sentence, different noun. */
function confirmDelete(title, subject, go) {
  store.confirm = {
    title: `${title}?`,
    body: `This cannot be undone. ${subject} will stop being referenced by anything that uses it.`,
    cta: title,
    danger: true,
    go,
  };
  store.rowMenu = null;
  renderContent();
  renderConfirm();
}

export async function deleteRow(id) {
  const { kind, item } = currentRow(id);
  if (!item) return;
  const paths = {
    policy: "policies",
    group: "groups",
    invite: "users",
    system: "systems",
    webhook: "allowlist",
  };
  const names = {
    policy: "Delete policy",
    group: "Delete group",
    invite: "Delete person",
    system: "Delete system",
    webhook: "Remove endpoint",
  };
  if (kind === "webhook") {
    // Deliveries do not re-check the allowlist: say what removing does and does not stop.
    store.confirm = {
      title: "Remove endpoint?",
      body: `New requests can no longer ask for webhooks under ${item.url_prefix}. Requests already created keep the callback they were accepted with.`,
      cta: "Remove endpoint",
      danger: true,
      go: async () => {
        await api(`/v1/dashboard/allowlist/${id}`, { method: "DELETE" });
        await reload();
        flash(`Removed ${item.name}`);
      },
    };
    store.rowMenu = null;
    renderContent();
    renderConfirm();
    return;
  }
  confirmDelete(names[kind], item.name || item.email, async () => {
    await api(`/v1/dashboard/${paths[kind]}/${id}`, { method: "DELETE" });
    await reload();
    flash(`Deleted ${item.name || item.email}`);
  });
}

export const actions = {
  async export(format) {
    const { from, to } = store.exportRange;
    if (!from || !to || from > to) {
      flash("Pick a start date before the end date", "error");
      return;
    }
    store.exporting = true;
    renderPanels();
    try {
      const params = new URLSearchParams({ format, from, to });
      const response = await fetch(`${API}/v1/dashboard/export?${params}`, {
        headers: { authorization: `Bearer ${store.token}` },
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error ?? `Export failed (${response.status})`);
      }
      // Same name the API puts in content-disposition, which a cross-origin
      // fetch cannot read without an expose-headers entry.
      const filename = `quirna-evidence-${from}-to-${to}.${format}`;
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      flash(`Downloaded ${filename}`);
    } catch (err) {
      flash(err instanceof Error ? err.message : "Export failed", "error");
    } finally {
      store.exporting = false;
      renderPanels();
    }
  },
  nav(arg) {
    store.area = arg;
    store.query = "";
    store.rowMenu = null;
    renderSidebar();
    renderMain();
  },
  outcome(arg) {
    store.outcomeTab = arg;
    store.detail = null;
    renderMain();
    renderRecordDetail();
  },
  tab(arg) {
    store.tab = arg;
    store.query = "";
    store.rowMenu = null;
    renderMain();
  },
  cta() {
    if (store.area === "record") {
      store.exportOpen = true;
      renderPanels();
      return;
    }
    const kind =
      store.area === "policies"
        ? "policy"
        : store.area === "groups"
          ? "group"
          : store.area === "webhooks"
            ? "webhook"
            : store.tab === "People"
              ? "invite"
              : "system";
    openModal(kind);
  },
  row(arg) {
    // An endpoint is a URL: there is nothing to edit, only add and remove.
    if (store.area === "webhooks") return;
    if (store.area === "record") {
      store.detail = arg;
      renderRecordDetail();
      return;
    }
    if (!canWrite(store.area, store.tab)) return;
    const { kind } = currentRow(arg);
    openModal(kind, arg);
  },
  menu(arg) {
    store.rowMenu = store.rowMenu === arg ? null : arg;
    renderContent();
  },
  "record-close"() {
    store.detail = null;
    renderRecordDetail();
  },
  async "record-copy"() {
    const record = (store.records ?? []).find((a) => a.id === store.detail);
    if (!record) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(record, null, 2));
      flash(`Copied ${record.id}`);
    } catch {
      flash("Could not copy", "error");
    }
  },
  "panel-close"() {
    store.exportOpen = false;
    renderPanels();
  },
  "menu-close"() {
    store.rowMenu = null;
    renderContent();
  },
  "row-edit"(arg) {
    const { kind } = currentRow(arg);
    openModal(kind, arg);
    renderContent();
  },
  "row-delete"(arg) {
    deleteRow(arg);
  },
  async "beta-request"(arg) {
    await withBusy(async () => {
      const { beta_requested } = await api("/v1/dashboard/beta-access", {
        method: "POST",
        body: JSON.stringify({ platform: arg }),
      });
      if (store.overview?.me) store.overview.me.beta_requested = beta_requested;
      renderSidebar();
      flash("Requested — we'll email you the invite");
    });
  },
  async "row-reenroll"(arg) {
    store.rowMenu = null;
    renderContent();
    await withBusy(async () => {
      await api(`/v1/dashboard/users/${arg}/reenroll`, { method: "POST" });
      flash("Enroll link sent");
    });
  },
  "row-rotate"(arg) {
    const { item } = currentRow(arg);
    store.rowMenu = null;
    store.confirm = {
      title: "Rotate signing key?",
      body: `Adds a second active key for ${item?.name ?? "this system"}. The current key keeps working until you deprecate it.`,
      cta: "Rotate key",
      go: async () => {
        const rotated = await api(`/v1/dashboard/systems/${arg}/rotate`, { method: "POST" });
        store.confirm = null;
        store.secret = {
          title: `New signing key for ${item?.name ?? "system"}`,
          body: "Shown once. Both keys work until you deprecate the old one.",
          token: rotated.token,
        };
        await reload();
        renderConfirm();
      },
    };
    renderContent();
    renderConfirm();
  },
  "key-deprecate"(arg) {
    const [systemId, keyId] = arg.split(":");
    const { item } = currentRow(systemId);
    const key = (item?.keys ?? []).find((k) => k.id === keyId);
    if (!key) return;
    store.rowMenu = null;
    store.confirm = {
      title: "Deprecate this key?",
      body: `${key.token_prefix}… for ${item?.name ?? "this system"} stops working immediately. Make sure the system is using its other key first.`,
      cta: "Deprecate key",
      danger: true,
      go: async () => {
        await api(`/v1/dashboard/systems/${systemId}/keys/${keyId}/deprecate`, { method: "POST" });
        store.confirm = null;
        flash("Key deprecated");
        await reload();
        renderConfirm();
      },
    };
    renderContent();
    renderConfirm();
  },
  "key-delete"(arg) {
    const [systemId, keyId] = arg.split(":");
    const { item } = currentRow(systemId);
    const key = (item?.keys ?? []).find((k) => k.id === keyId);
    if (!key) return;
    store.rowMenu = null;
    store.confirm = {
      title: "Delete this key?",
      body: `Removes the deprecated key ${key.token_prefix}… for ${item?.name ?? "this system"} from the list for good. It already stopped working when it was deprecated.`,
      cta: "Delete key",
      danger: true,
      go: async () => {
        await api(`/v1/dashboard/systems/${systemId}/keys/${keyId}`, { method: "DELETE" });
        store.confirm = null;
        flash("Key deleted");
        await reload();
        renderConfirm();
      },
    };
    renderContent();
    renderConfirm();
  },
  "acct-toggle"() {
    store.acctOpen = !store.acctOpen;
    renderSidebar();
  },
  "acct-close"() {
    store.acctOpen = false;
    renderSidebar();
  },
  "acct-settings"() {
    store.acctOpen = false;
    store.area = "account";
    renderAll();
  },
  async "acct-switch"() {
    store.acctOpen = false;
    renderSidebar();
    await withBusy(async () => {
      const { orgs } = await api("/v1/dashboard/orgs");
      if (!orgs || orgs.length < 2) {
        flash("Only one organization on this account");
        return;
      }
      const email = store.overview?.me?.email ?? store.email;
      signOutLocal();
      store.login = { ...store.login, email, orgs, orgId: orgs[0].id, step: "org" };
      renderAll();
    });
  },
  "acct-signout"() {
    store.acctOpen = false;
    store.confirm = {
      title: "Sign out?",
      body: "",
      cta: "Sign out",
      danger: true,
      go: async () => {
        await api("/v1/auth/signout", { method: "POST" }).catch(() => undefined);
        signOutLocal();
      },
    };
    renderSidebar();
    renderConfirm();
  },
  "confirm-cancel"() {
    store.confirm = null;
    renderConfirm();
  },
  async "confirm-go"() {
    const c = store.confirm;
    if (!c) return;
    await withBusy(async () => {
      try {
        await c.go();
      } finally {
        if (store.confirm === c) store.confirm = null;
        renderConfirm();
      }
    });
  },
  "secret-close"() {
    store.secret = null;
    renderConfirm();
  },
  async copy(arg) {
    try {
      await navigator.clipboard.writeText(arg);
      flash("Copied");
    } catch {
      flash("Could not copy", "error");
    }
  },
  "modal-close"() {
    closeModal();
  },
  async "modal-submit"() {
    await withBusy(async () => {
      const text = await submitModal();
      // The write landed: close and show its one-time secret (a new system's
      // key) before reloading, so a failed reload can neither hide the key nor
      // leave the modal open to submit the same thing twice.
      closeModal();
      renderConfirm();
      flash(text);
      await reload();
    });
  },
  "field-open"(arg) {
    store.openField = store.openField === arg ? null : arg;
    store.pickerQuery = "";
    renderModal();
  },
  "field-pick"(arg) {
    const { key, value } = JSON.parse(arg);
    store.form[key] = value;
    store.openField = null;
    renderModal();
  },
  "picker-toggle"(arg) {
    const { key, value } = JSON.parse(arg);
    const list = store.form[key] ?? [];
    store.form[key] = list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
    renderModal();
  },
  op(arg) {
    store.form.op = arg;
    renderModal();
  },
  "line-n"(arg) {
    const { pi, li, d } = JSON.parse(arg);
    const line = store.form.paths[pi]?.[li];
    if (line) line.n = Math.max(1, line.n + d);
    renderModal();
  },
  "line-remove"(arg) {
    const { pi, li } = JSON.parse(arg);
    const paths = store.form.paths;
    paths[pi] = paths[pi].filter((_, i) => i !== li);
    const cleaned = paths.filter((p, i) => p.length || i === 0);
    store.form.paths = cleaned.length ? cleaned : [[]];
    renderModal();
  },
  "line-add"(arg) {
    const { pi, group_id } = JSON.parse(arg);
    store.form.paths[pi].push({ group_id, n: 1 });
    store.openField = null;
    store.pickerQuery = "";
    renderModal();
  },
  "path-add"() {
    store.form.paths.push([]);
    store.openField = `path.${store.form.paths.length - 1}`;
    store.pickerQuery = "";
    renderModal();
  },
  "path-remove"(arg) {
    const pi = Number(arg);
    store.form.paths = store.form.paths.filter((_, i) => i !== pi);
    store.openField = null;
    renderModal();
  },
  async "slack-connect"() {
    // Opened before the await: a popup blocked by the browser is the one
    // failure this flow cannot recover from.
    const tab = window.open("", "_blank");
    await withBusy(async () => {
      try {
        const { url } = await api("/v1/dashboard/slack/install-link", { method: "POST" });
        if (tab) tab.location = url;
        else window.location.href = url;
      } catch (err) {
        if (tab) tab.close();
        throw err;
      }
    });
  },
  async "billing-checkout"() {
    // Same tab: Polar sends the buyer back to the Console when it is done.
    await withBusy(async () => {
      const { url } = await api("/v1/dashboard/billing/checkout", { method: "POST" });
      window.location.href = url;
    });
  },
  async "billing-portal"() {
    const tab = window.open("", "_blank");
    await withBusy(async () => {
      try {
        const { url } = await api("/v1/dashboard/billing/portal", { method: "POST" });
        if (tab) tab.location = url;
        else window.location.href = url;
      } catch (err) {
        if (tab) tab.close();
        throw err;
      }
    });
  },
  "slack-disconnect"(arg) {
    const { team_id, team_name } = JSON.parse(arg);
    const name = team_name || team_id;
    store.confirm = {
      title: `Disconnect ${name}?`,
      body: `/quirna and @quirna stop working in ${name} straight away, and requests already waiting there stop being updated in the channel — they keep running, and you decide them from the phone as usual. Reconnecting is the same button, but it needs a workspace owner to approve the install again.`,
      cta: "Disconnect",
      danger: true,
      go: async () => {
        await api(`/v1/dashboard/slack/${encodeURIComponent(team_id)}`, { method: "DELETE" });
        store.confirm = null;
        flash(`Disconnected ${name}`);
        await reload();
        renderConfirm();
      },
    };
    renderContent();
    renderConfirm();
  },
  /* Deleting, ADR-0025. Asking only sends the email; the link in it is what
     starts the thirty days, so the copy here promises nothing irreversible. */
  "account-delete"() {
    store.confirm = {
      title: "Delete your account?",
      body: "We email you a link to confirm. Once you use it, your account is deleted in 30 days and you can cancel any time before that. Decisions you already signed keep your name on them — the signature covers it and rewriting it would destroy the record.",
      cta: "Email me the link",
      danger: true,
      go: async () => {
        await api("/v1/dashboard/account/deletion", { method: "POST" });
        store.confirm = null;
        flash("Check your email to confirm");
        await reload();
        renderConfirm();
      },
    };
    renderContent();
    renderConfirm();
  },
  "owner-transfer"() {
    openModal("owner");
  },
  "org-delete"() {
    const name = store.overview?.org?.name ?? "this organization";
    store.confirm = {
      title: `Delete ${name}?`,
      body: "We email you a link to confirm. Once you use it, everything in this organization — people, policies, systems and the entire approval record — is deleted in 30 days, and the subscription stops renewing. Export the evidence before then: afterwards there is nothing left to export.",
      cta: "Email me the link",
      danger: true,
      go: async () => {
        await api("/v1/dashboard/org/deletion", { method: "POST" });
        store.confirm = null;
        flash("Check your email to confirm");
        await reload();
        renderConfirm();
      },
    };
    renderContent();
    renderConfirm();
  },
  async "deletion-cancel"(arg) {
    const path = arg === "org" ? "/v1/dashboard/org/deletion" : "/v1/dashboard/account/deletion";
    await withBusy(async () => {
      await api(path, { method: "DELETE" });
      flash("Deletion cancelled");
      await reload();
    });
  },
  async "setting-toggle"(arg) {
    const s = store.overview.settings;
    await withBusy(async () => {
      const { settings } = await api("/v1/dashboard/settings", {
        method: "PATCH",
        body: JSON.stringify({ [arg]: !s[arg] }),
      });
      store.overview.settings = settings;
      renderContent();
      flash("Saved");
    });
  },
  async "setting-choice"(arg) {
    const { key, value } = JSON.parse(arg);
    await withBusy(async () => {
      const { settings } = await api("/v1/dashboard/settings", {
        method: "PATCH",
        body: JSON.stringify({ [key]: value }),
      });
      store.overview.settings = settings;
      renderContent();
      flash("Saved");
    });
  },
  theme(arg) {
    const { value } = JSON.parse(arg);
    store.theme = value;
    applyTheme();
    renderPanels();
  },
  "login-back"() {
    store.login = {
      ...store.login,
      step: "email",
      method: "otp",
      orgs: [],
      orgId: "",
      orgName: "",
      code: "",
      credential: "",
      error: "",
      sent: false,
    };
    renderAll();
  },
};

/** One click listener for the whole console; see the note at the top. */
export function bindEvents() {
  root.addEventListener("click", (event) => {
    const target = event.target.closest("[data-act]");
    if (!target) return;
    const act = target.getAttribute("data-act");
    const handler = actions[act];
    if (!handler) return;
    event.preventDefault();
    event.stopPropagation();
    handler(target.getAttribute("data-arg"));
  });

  root.addEventListener("change", (event) => {
    const key = event.target.getAttribute?.("data-export");
    if (!key) return;
    store.exportRange = { ...store.exportRange, [key]: event.target.value };
    renderPanels();
  });

  root.addEventListener("input", (event) => {
    const el = event.target;
    if (el.id === "query") {
      store.query = el.value;
      renderContent();
      return;
    }
    const bind = el.getAttribute("data-bind");
    if (bind) {
      store.form[bind] = el.value;
      refreshPreview();
      return;
    }
    if (el.hasAttribute("data-picker-search")) {
      store.pickerQuery = el.value;
      const list = el.closest(".picker-panel")?.querySelector(".picker-list");
      if (!list) return;
      const key = store.openField ?? "";
      if (key.startsWith("path.")) {
        const pi = Number(key.slice(5));
        const path = store.form.paths[pi] ?? [];
        const q = store.pickerQuery.trim().toLowerCase();
        const available = groupOptions()
          .filter((o) => !path.some((l) => l.group_id === o.value))
          .filter((o) => !q || o.label.toLowerCase().includes(q));
        list.innerHTML = available.length
          ? available
              .map(
                (o) =>
                  `<button type="button" class="option" data-act="line-add" data-arg="${attr({ pi, group_id: o.value })}"><span class="v">${esc(o.label)}</span><span class="m">${esc(o.meta)}</span></button>`,
              )
              .join("")
          : `<div class="no-match">No matches</div>`;
        return;
      }
      const options = key === "kinds" ? kindOptions() : groupOptions();
      const q = store.pickerQuery.trim().toLowerCase();
      list.innerHTML = pickerListHtml(
        key,
        options.filter((o) => !q || o.label.toLowerCase().includes(q)),
        store.form[key] ?? [],
      );
    }
  });

  root.addEventListener("submit", async (event) => {
    if (event.target.id !== "login-form") return;
    event.preventDefault();
    await withBusy(async () => {
      try {
        await loginSubmit();
      } catch (err) {
        store.login.error = err instanceof Error ? err.message : "Sign in failed";
      }
    });
    renderAll();
  });
}
