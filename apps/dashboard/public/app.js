const API =
  window.CHECKPOINT_API_URL ??
  localStorage.getItem("checkpoint_api_url") ??
  "http://127.0.0.1:3000";

const tokenKey = "checkpoint_dashboard_token";
const emailKey = "checkpoint_dashboard_email";
const orgKey = "checkpoint_dashboard_org";
const themeKey = "checkpoint_theme";

const login = document.getElementById("login");
const loginForm = document.getElementById("login-form");
const loginBack = document.getElementById("login-back");
const app = document.getElementById("app");
const emailInput = document.getElementById("email");
const emailField = document.getElementById("email-field");
const codeInput = document.getElementById("code");
const codeField = document.getElementById("code-field");
const orgPicker = document.getElementById("org-picker");
const orgSelect = document.getElementById("org");
const orgNameField = document.getElementById("org-name-field");
const orgNameInput = document.getElementById("org-name");
const primary = document.getElementById("primary");
const errorEl = document.getElementById("error");
const signOut = document.getElementById("sign-out");
const themeToggle = document.getElementById("theme-toggle");
const settingsOrg = document.getElementById("settings-org");
const settingsKey = document.getElementById("settings-key");
const usersBody = document.getElementById("users-body");
const policiesBody = document.getElementById("policies-body");
const groupsBody = document.getElementById("groups-body");
const approvalsBody = document.getElementById("approvals-body");
const toastEl = document.getElementById("toast");
const modal = document.getElementById("modal");
const modalTitle = document.getElementById("modal-title");
const modalForm = document.getElementById("modal-form");

const editIcon = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75z"/></svg>`;
const sunIcon = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M6.76 4.84l-1.8-1.79-1.41 1.41 1.79 1.8zM1 13h3v-2H1zm10-9h2V1h-2zm9.66 2.46l-1.41-1.41-1.79 1.79 1.41 1.41zM17.24 19.16l1.79 1.8 1.41-1.41-1.8-1.79zM20 11v2h3v-2zM12 21h-2v3h2zm-7.07-.05l1.41 1.41 1.8-1.79-1.41-1.41zM12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12z"/></svg>`;
const moonIcon = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12.7 2a8.5 8.5 0 1 0 8.6 10.7A7 7 0 0 1 12.7 2z"/></svg>`;

/** @type {"email" | "org" | "signup" | "code"} */
let step = "email";
let selectedOrgId = "";
let signupOrgName = "";
/** @type {any} */
let overview = null;
let approvals = [];
let approvalFilter = "pending";
let pollTimer = 0;
let toastTimer = 0;

function currentTheme() {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function applyTheme(theme) {
  const next = theme === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = next;
  localStorage.setItem(themeKey, next);
  themeToggle.innerHTML = next === "dark" ? sunIcon : moonIcon;
}

function showError(message) {
  if (!message) {
    errorEl.classList.add("hidden");
    errorEl.textContent = "";
    return;
  }
  errorEl.textContent = message;
  errorEl.classList.remove("hidden");
}

function toast(message, kind = "") {
  toastEl.textContent = message;
  toastEl.className = `toast${kind ? ` ${kind}` : ""}`;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.add("hidden"), 4200);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

async function api(path, init = {}) {
  const token = localStorage.getItem(tokenKey);
  const response = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error ?? `Request failed (${response.status})`);
  }
  return data;
}

function apiKeyStorage(orgId) {
  return `checkpoint_api_key:${orgId}`;
}

function rememberApiKey(orgId, token) {
  if (orgId && token) sessionStorage.setItem(apiKeyStorage(orgId), token);
}

function rememberedApiKey(orgId) {
  return orgId ? sessionStorage.getItem(apiKeyStorage(orgId)) ?? "" : "";
}

async function copyText(value) {
  if (!value) return;
  await navigator.clipboard.writeText(value);
}

function isAdmin() {
  return overview?.me?.role === "admin";
}

function setLoggedIn(token, email) {
  localStorage.setItem(tokenKey, token);
  localStorage.setItem(emailKey, email);
  login.classList.add("hidden");
  app.classList.remove("hidden");
}

function syncLoginFields() {
  emailField.classList.toggle("hidden", step !== "email");
  orgPicker.classList.toggle("hidden", step !== "org");
  orgNameField.classList.toggle("hidden", step !== "signup");
  codeField.classList.toggle("hidden", step !== "code");
  loginBack.classList.toggle("hidden", step === "email");
  primary.textContent = "Continue";
}

function resetLogin() {
  step = "email";
  selectedOrgId = "";
  signupOrgName = "";
  codeInput.value = "";
  if (orgNameInput) orgNameInput.value = "";
  showError("");
  syncLoginFields();
}

function setLoggedOut() {
  localStorage.removeItem(tokenKey);
  localStorage.removeItem(orgKey);
  login.classList.remove("hidden");
  app.classList.add("hidden");
  resetLogin();
}

function groupFor(userId) {
  return (overview?.memberships ?? []).find((row) => row.user_id === userId);
}

function groupName(groupId) {
  return (overview?.groups ?? []).find((group) => group.id === groupId)?.name ?? "—";
}

function displayName(user) {
  return user.name || user.email?.split("@")[0] || user.email;
}

function roleLabel(role) {
  return role === "admin" ? "Admin" : "Approver";
}

function statusLabel(status) {
  if (status === "pending") return "Pending";
  if (status === "approved") return "Approved";
  if (status === "rejected") return "Rejected";
  if (status === "timed_out") return "Timed out";
  return status;
}

function statusClass(status) {
  if (status === "pending") return "warn";
  if (status === "approved") return "ok";
  if (status === "rejected" || status === "timed_out") return "deny";
  return "muted";
}

const TIERS = ["routine", "elevated", "critical"];

function tierLabel(tier) {
  if (tier === "critical") return "Critical";
  if (tier === "elevated") return "Elevated";
  return "Routine";
}

function tierPill(tier) {
  const cls = tier === "critical" ? "deny" : tier === "elevated" ? "warn" : "ok";
  return `<span class="pill ${cls}">${tierLabel(tier)}</span>`;
}

function tierOptions(selected = "routine") {
  return TIERS.map(
    (tier) =>
      `<option value="${tier}" ${tier === selected ? "selected" : ""}>${tierLabel(tier)}</option>`,
  ).join("");
}

function when(iso) {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  return new Date(ms).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function closeMenus(except) {
  document.querySelectorAll(".menu").forEach((el) => {
    if (el !== except) el.classList.add("hidden");
  });
}

function closeModal() {
  modal.classList.add("hidden");
  modalForm.innerHTML = "";
}

function openModal(title, fields, onSubmit, submitLabel = "Save") {
  modalTitle.textContent = title;
  modalForm.innerHTML = `${fields}
    <div class="modal-actions">
      <button type="button" class="ghost" data-close>Cancel</button>
      <button type="submit">${submitLabel}</button>
    </div>`;
  modal.classList.remove("hidden");
  modalForm.querySelector("[data-close]")?.addEventListener("click", closeModal);
  modalForm.onsubmit = async (event) => {
    event.preventDefault();
    const submit = modalForm.querySelector('button[type="submit"]');
    if (submit) submit.disabled = true;
    try {
      await onSubmit(new FormData(modalForm));
      closeModal();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not save", "error");
    } finally {
      if (submit) submit.disabled = false;
    }
  };
  modalForm.querySelector("input, select")?.focus();
}

function confirmModal(title, message, confirmLabel, onConfirm) {
  openModal(
    title,
    `<p>${escapeHtml(message)}</p>`,
    async () => {
      await onConfirm();
    },
    confirmLabel,
  );
  modalForm.querySelector('button[type="submit"]')?.classList.add("danger");
}

function groupOptions(selected = "", includeBlank = false) {
  const groups = overview?.groups ?? [];
  const options = groups.map(
    (group) =>
      `<option value="${escapeHtml(group.id)}" ${
        group.id === selected ? "selected" : ""
      }>${escapeHtml(group.name)}</option>`,
  );
  if (includeBlank) options.unshift(`<option value="">None</option>`);
  return options.join("");
}

function rowMenu(kind, id) {
  return `<div class="menu-wrap">
    <button type="button" class="icon-btn" data-menu="${kind}" data-id="${escapeHtml(id)}" aria-label="Edit">${editIcon}</button>
    <div class="menu hidden" data-menu-for="${kind}-${escapeHtml(id)}"></div>
  </div>`;
}

function renderOverview() {
  const admin = isAdmin();
  document.getElementById("new-user")?.classList.toggle("hidden", !admin);
  document.getElementById("new-policy")?.classList.toggle("hidden", !admin);
  document.getElementById("new-group")?.classList.toggle("hidden", !admin);
  document.getElementById("tab-settings")?.classList.toggle("hidden", !admin);
  if (!admin && document.querySelector(".tab.is-active")?.getAttribute("data-tab") === "settings") {
    document.querySelector('.tab[data-tab="approvals"]')?.click();
  }
  renderSettings();

  usersBody.innerHTML = (overview?.users ?? [])
    .map((user) => {
      const group = groupFor(user.id);
      return `<tr>
        <td>${escapeHtml(displayName(user))}</td>
        <td>${escapeHtml(user.email)}</td>
        <td>${escapeHtml(roleLabel(user.role))}</td>
        <td>${escapeHtml(group?.group_name ?? "—")}</td>
        <td>${
          user.verified
            ? `<span class="pill ok">Verified</span>`
            : `<span class="pill warn">Pending</span>`
        }</td>
        <td class="actions">${admin ? rowMenu("user", user.id) : ""}</td>
      </tr>`;
    })
    .join("");

  const policies = overview?.kindPolicies ?? [];
  policiesBody.innerHTML = policies.length
    ? policies
        .map(
          (policy) => `<tr>
            <td>${escapeHtml(policy.name || policy.kind)}</td>
            <td>${escapeHtml(policy.kind)}</td>
            <td>${tierPill(policy.tier)}</td>
            <td>${escapeHtml(String(policy.required_approvals ?? 1))}</td>
            <td>${escapeHtml(groupName(policy.group_id))}</td>
          </tr>`,
        )
        .join("")
    : `<tr><td colspan="5" class="empty">No policies yet.</td></tr>`;

  const groups = overview?.groups ?? [];
  groupsBody.innerHTML = groups.length
    ? groups
        .map(
          (group) => `<tr>
            <td>${escapeHtml(group.name)}</td>
            <td class="actions">${admin ? rowMenu("group", group.id) : ""}</td>
          </tr>`,
        )
        .join("")
    : `<tr><td colspan="2" class="empty">No groups yet.</td></tr>`;
}

function renderSettings() {
  const orgId = overview?.org?.id ?? "";
  settingsOrg.value = orgId;
  settingsKey.value = rememberedApiKey(orgId);
}

async function loadApiKeys() {
  if (!isAdmin()) return;
  const data = await api("/v1/dashboard/api-keys");
  const orgId = data.org_id ?? overview?.org?.id ?? "";
  if (!rememberedApiKey(orgId)) {
    const prefix = data.keys?.[0]?.token_prefix ?? "";
    settingsKey.value = prefix;
  }
}

function renderApprovals() {
  const rows = (approvals ?? []).filter((row) =>
    approvalFilter === "all" ? true : row.status === "pending",
  );
  if (!rows.length) {
    approvalsBody.innerHTML = `<tr><td colspan="4" class="empty">${
      approvalFilter === "pending" ? "No pending approvals." : "No approvals yet."
    }</td></tr>`;
    return;
  }
  approvalsBody.innerHTML = rows
    .map((row) => {
      const people = (row.nominated ?? []).map((person) => {
        const state =
          person.state === "approved" ? "done" : person.state === "rejected" ? "rejected" : "";
        return `<li class="nominee ${state}">${escapeHtml(person.name || person.email)}</li>`;
      });
      const meta = [
        tierLabel(row.tier),
        row.environment,
        row.requester_name,
        row.policy_name && row.policy_name !== row.kind ? row.policy_name : row.kind,
      ]
        .filter(Boolean)
        .map(escapeHtml)
        .join(" · ");
      return `<tr>
        <td>
          <span class="request-kind">${meta}</span>
          <div class="request-title">${escapeHtml(row.message)}</div>
        </td>
        <td><span class="pill ${statusClass(row.status)}">${statusLabel(row.status)}</span></td>
        <td>${escapeHtml(when(row.created_at))}</td>
        <td><ul class="nominated">${
          people.join("") || `<li class="nominee">—</li>`
        }</ul></td>
      </tr>`;
    })
    .join("");
}

async function loadApprovals() {
  const data = await api("/v1/dashboard/approvals");
  approvals = data.approvals ?? [];
  renderApprovals();
}

function startPolling() {
  window.clearInterval(pollTimer);
  pollTimer = window.setInterval(() => {
    loadApprovals().catch(() => undefined);
  }, 4000);
}

async function loadOverview() {
  overview = await api("/v1/dashboard/overview");
  renderOverview();
  await loadApiKeys().catch(() => undefined);
}

async function requestCode() {
  const email = emailInput.value.trim().toLowerCase();
  if (!email) throw new Error("Enter your email");

  if (step === "org" && selectedOrgId === "__new__") {
    step = "signup";
    syncLoginFields();
    orgNameInput.focus();
    return;
  }

  const body = { email };
  if (step === "org" && selectedOrgId) body.org_id = selectedOrgId;
  if (step === "signup") {
    signupOrgName = orgNameInput.value.trim();
    if (!signupOrgName) throw new Error("Enter an organization name");
    body.org_name = signupOrgName;
  }

  const result = await api("/v1/auth/otp/request", {
    method: "POST",
    body: JSON.stringify(body),
  });

  if (result.orgs?.length > 1 && step === "email") {
    orgSelect.innerHTML = [
      ...result.orgs.map(
        (org) => `<option value="${org.id}">${escapeHtml(org.name)}</option>`,
      ),
      `<option value="__new__">Create organization</option>`,
    ].join("");
    selectedOrgId = result.orgs[0].id;
    orgSelect.value = selectedOrgId;
    step = "org";
    syncLoginFields();
    return;
  }

  if (result.orgs?.length === 1 && step === "email") {
    selectedOrgId = result.orgs[0].id;
    step = "org";
    await requestCode();
    return;
  }

  if (result.can_signup && step !== "signup") {
    step = "signup";
    syncLoginFields();
    orgNameInput.focus();
    return;
  }

  step = "code";
  codeInput.value = "";
  syncLoginFields();
  codeInput.focus();
}

async function enter() {
  const email = emailInput.value.trim().toLowerCase();
  const code = codeInput.value.trim();
  if (!code) throw new Error("Enter the code");
  const verifyBody = { email, code };
  if (selectedOrgId) verifyBody.org_id = selectedOrgId;
  const session = await api("/v1/auth/otp", {
    method: "POST",
    body: JSON.stringify(verifyBody),
  });
  if (selectedOrgId) localStorage.setItem(orgKey, selectedOrgId);
  if (session.api_key && session.user?.org_id) {
    rememberApiKey(session.user.org_id, session.api_key);
  }
  setLoggedIn(session.token, email);
  await loadOverview();
  await loadApprovals();
  startPolling();
}

function userMenuItems(userId) {
  const self = overview?.me?.id === userId;
  return `
    <button type="button" data-action="reenroll" data-id="${escapeHtml(userId)}">Re-enroll</button>
    <button type="button" data-action="edit-user" data-id="${escapeHtml(userId)}">Edit</button>
    <button type="button" data-action="assign-group" data-id="${escapeHtml(userId)}">Assign group</button>
    ${
      self
        ? ""
        : `<button type="button" class="danger" data-action="delete-user" data-id="${escapeHtml(userId)}">Delete</button>`
    }
  `;
}

function groupMenuItems(groupId) {
  return `
    <button type="button" data-action="edit-group" data-id="${escapeHtml(groupId)}">Edit</button>
    <button type="button" class="danger" data-action="delete-group" data-id="${escapeHtml(groupId)}">Delete</button>
  `;
}

function openRowMenu(button) {
  const kind = button.getAttribute("data-menu");
  const id = button.getAttribute("data-id");
  const menu = button.parentElement.querySelector(".menu");
  const opening = menu.classList.contains("hidden");
  closeMenus();
  if (!opening) return;
  menu.innerHTML = kind === "user" ? userMenuItems(id) : groupMenuItems(id);
  menu.classList.remove("hidden");
}

async function handleMenuAction(action, id) {
  closeMenus();
  if (action === "reenroll") {
    await api(`/v1/dashboard/users/${id}/reenroll`, { method: "POST" });
    toast("Enroll link sent");
    return;
  }
  if (action === "edit-user") {
    const user = (overview?.users ?? []).find((row) => row.id === id);
    openModal(
      "Edit user",
      `<label>Name <input name="name" required value="${escapeHtml(user?.name ?? "")}" /></label>`,
      async (form) => {
        await api(`/v1/dashboard/users/${id}`, {
          method: "PATCH",
          body: JSON.stringify({ name: String(form.get("name") ?? "").trim() }),
        });
        await loadOverview();
        toast("User updated");
      },
    );
    return;
  }
  if (action === "assign-group") {
    const group = groupFor(id);
    openModal(
      "Assign group",
      `<label>Group
         <select name="group_id">${groupOptions(group?.group_id ?? "", true)}</select>
       </label>`,
      async (form) => {
        await api(`/v1/dashboard/users/${id}`, {
          method: "PATCH",
          body: JSON.stringify({ group_id: String(form.get("group_id") ?? "") }),
        });
        await loadOverview();
        toast("Group updated");
      },
    );
    return;
  }
  if (action === "delete-user") {
    confirmModal("Delete user", "Delete this user? This cannot be undone.", "Delete", async () => {
      await api(`/v1/dashboard/users/${id}`, { method: "DELETE" });
      await loadOverview();
      toast("User deleted");
    });
    return;
  }
  if (action === "edit-group") {
    const group = (overview?.groups ?? []).find((row) => row.id === id);
    openModal(
      "Edit group",
      `<label>Name <input name="name" required value="${escapeHtml(group?.name ?? "")}" /></label>`,
      async (form) => {
        await api(`/v1/dashboard/groups/${id}`, {
          method: "PATCH",
          body: JSON.stringify({ name: String(form.get("name") ?? "").trim() }),
        });
        await loadOverview();
        toast("Group updated");
      },
    );
    return;
  }
  if (action === "delete-group") {
    confirmModal("Delete group", "Delete this group?", "Delete", async () => {
      await api(`/v1/dashboard/groups/${id}`, { method: "DELETE" });
      await loadOverview();
      toast("Group deleted");
    });
  }
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  showError("");
  primary.disabled = true;
  try {
    if (step === "email" || step === "org" || step === "signup") {
      await requestCode();
      return;
    }
    await enter();
  } catch (err) {
    showError(err instanceof Error ? err.message : "Sign in failed");
  } finally {
    primary.disabled = false;
  }
});

loginBack.addEventListener("click", () => {
  showError("");
  if (step === "code") {
    step = selectedOrgId ? "org" : signupOrgName ? "signup" : "email";
    if (step === "org" && !orgSelect.options.length) step = "email";
    syncLoginFields();
    return;
  }
  if (step === "signup" || step === "org") {
    step = "email";
    selectedOrgId = "";
    signupOrgName = "";
    syncLoginFields();
  }
});

orgSelect?.addEventListener("change", () => {
  selectedOrgId = orgSelect.value;
  if (selectedOrgId === "__new__") {
    step = "signup";
    syncLoginFields();
    orgNameInput.focus();
    return;
  }
  step = "org";
  syncLoginFields();
});

signOut.addEventListener("click", () => {
  window.clearInterval(pollTimer);
  setLoggedOut();
});

themeToggle.addEventListener("click", () => {
  applyTheme(currentTheme() === "dark" ? "light" : "dark");
});

document.getElementById("copy-org")?.addEventListener("click", async () => {
  await copyText(settingsOrg.value);
  toast("Org ID copied");
});

document.getElementById("copy-key")?.addEventListener("click", async () => {
  if (!settingsKey.value) return;
  await copyText(settingsKey.value);
  toast("API key copied");
});

document.getElementById("mint-key")?.addEventListener("click", async () => {
  try {
    const result = await api("/v1/dashboard/api-keys", {
      method: "POST",
      body: JSON.stringify({ name: "dashboard" }),
    });
    rememberApiKey(result.org_id, result.token);
    settingsKey.value = result.token;
    toast("API key created", "ok");
  } catch (err) {
    toast(err instanceof Error ? err.message : "Could not create key", "error");
  }
});

document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((el) => el.classList.remove("is-active"));
    tab.classList.add("is-active");
    const name = tab.getAttribute("data-tab");
    for (const panel of ["approvals", "users", "policy", "groups", "settings"]) {
      document.getElementById(`panel-${panel}`).classList.toggle("hidden", panel !== name);
    }
  });
});

document.querySelectorAll("#approval-filters .chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    document
      .querySelectorAll("#approval-filters .chip")
      .forEach((el) => el.classList.remove("is-active"));
    chip.classList.add("is-active");
    approvalFilter = chip.getAttribute("data-filter") ?? "pending";
    renderApprovals();
  });
});

document.getElementById("new-user")?.addEventListener("click", () => {
  openModal(
    "New user",
    `<label>Email <input name="email" type="email" required /></label>
     <label>Role
       <select name="role">
         <option value="approver">Approver</option>
         <option value="admin">Admin</option>
       </select>
     </label>
     <label>Group
       <select name="group_id">
         ${groupOptions("", true)}
       </select>
     </label>`,
    async (form) => {
      const email = String(form.get("email") ?? "")
        .trim()
        .toLowerCase();
      await api("/v1/dashboard/invites", {
        method: "POST",
        body: JSON.stringify({
          email,
          role: form.get("role"),
          group_id: form.get("group_id") || undefined,
        }),
      });
      await loadOverview();
      toast("User created", "ok");
    },
  );
});

document.getElementById("new-policy")?.addEventListener("click", () => {
  const groups = overview?.groups ?? [];
  openModal(
    "New policy",
    `<label>Name <input name="name" required /></label>
     <label>Kind <input name="kind" required /></label>
     <label>Tier
       <select name="tier">${tierOptions()}</select>
     </label>
     <label>Required approvals <input name="required_approvals" type="number" min="1" value="1" required /></label>
     <label>Timeout (minutes) <input name="timeout_minutes" type="number" min="1" value="240" required /></label>
     <label>Group
       <select name="group_id" ${groups.length ? "required" : "disabled"}>
         ${groups.length ? groupOptions() : ""}
       </select>
     </label>`,
    async (form) => {
      if (!groups.length) throw new Error("Create a group first");
      await api("/v1/dashboard/policies/kind", {
        method: "POST",
        body: JSON.stringify({
          name: String(form.get("name") ?? "").trim(),
          kind: String(form.get("kind") ?? "").trim(),
          tier: String(form.get("tier") ?? "routine"),
          required_approvals: Number(form.get("required_approvals") || 1),
          timeout_seconds: Math.max(60, Number(form.get("timeout_minutes") || 240) * 60),
          group_id: form.get("group_id"),
        }),
      });
      await loadOverview();
      toast("Policy created", "ok");
    },
  );
});

document.getElementById("new-group")?.addEventListener("click", () => {
  openModal(
    "New group",
    `<label>Name <input name="name" required /></label>`,
    async (form) => {
      await api("/v1/dashboard/groups", {
        method: "POST",
        body: JSON.stringify({ name: String(form.get("name") ?? "").trim() }),
      });
      await loadOverview();
      toast("Group created", "ok");
    },
  );
});

document.addEventListener("click", async (event) => {
  const menuBtn = event.target.closest("[data-menu]");
  if (menuBtn) {
    event.stopPropagation();
    openRowMenu(menuBtn);
    return;
  }
  const action = event.target.closest("[data-action]");
  if (action) {
    event.stopPropagation();
    try {
      await handleMenuAction(action.getAttribute("data-action"), action.getAttribute("data-id"));
    } catch (err) {
      toast(err instanceof Error ? err.message : "Action failed", "error");
    }
    return;
  }
  if (!event.target.closest(".menu-wrap")) closeMenus();
});

modal.addEventListener("click", (event) => {
  if (event.target === modal) closeModal();
});

applyTheme(localStorage.getItem(themeKey) === "dark" ? "dark" : "light");
resetLogin();

if (localStorage.getItem(tokenKey)) {
  setLoggedIn(localStorage.getItem(tokenKey), localStorage.getItem(emailKey) ?? "");
  Promise.all([loadOverview(), loadApprovals()])
    .then(() => startPolling())
    .catch(() => setLoggedOut());
}
