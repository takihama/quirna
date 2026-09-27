# Quirna

Soft human-in-the-loop approvals: a calling system asks Quirna to pause before a risky action; a human confirms on their phone; Quirna tells the caller to execute.

## Language

**Organization**:
The tenant that owns users, groups, policies, API keys, and approval requests. Scoped by `org_id`.
_Avoid_: Tenant, workspace, account

**User**:
A person belonging to one Organization, with one Role. The same email may belong to multiple Organizations as separate Users.
_Avoid_: Member, account, operator

**Role**:
What a User may do: Org admin (everything), Policy admin (policies and groups), Approver (decide only), Auditor and Viewer (read the Console, never decide). Only Org admin and Policy admin write in the Console.
_Avoid_: Permission level, access level

**Admin**:
Short for Org admin — a User who may manage people, groups, policies, Systems and Settings for their Organization in the Console. Billing and closing the Organization are the Owner's.
_Avoid_: Owner (that is one specific Org admin)

**Owner**:
The one Org admin who holds an Organization: set at signup, moved only by the Owner handing it to another Org admin. Only the Owner sees Billing, closes the Organization or transfers it; the Owner cannot be demoted or deleted, nor delete their own account, while they hold it. Not a Role — an Owner is an Org admin in every other way (ADR-0028).
_Avoid_: Creator, super admin, primary admin

**Approver**:
A User who may decide Approval Requests they are eligible for. Default role when invited. Auditors and Viewers can never approve, even when in a nominated Group.
_Avoid_: Reviewer, signer

**Group**:
A named set of Users used by a Policy to decide who is nominated to approve.
_Avoid_: Team, role (role is Admin/Approver)

**Policy**:
Rules for an Approval Request: the Quorum Paths that nominate Groups, the Condition that decides whether a human is needed, the Environment it applies to, expiry, and whether the requester may approve. Kind Policies override the Organization default for a given Kind (and Environment).
_Avoid_: Rule, workflow

**Quorum Path**:
One way to satisfy a Policy: a list of lines, each "n approvals from members of Group". A Policy holds one or more paths; any satisfied path approves the request ("1 of Treasury Admins and 1 of Security Leads, or 2 of Treasury Admins").
_Avoid_: Approval chain, signature set, "required approvals" (that is the legacy single-line form)

**Condition**:
The "Require approval when" rule on a Policy: a subject (an identifier key), an operator (`always`, `>`, `≥`, `is`, `in`) and a value. When it does not match, the request is Auto-approved. Missing or incomparable values fail closed (a human is asked).
_Avoid_: Trigger (informal only), filter, threshold alone

**Auto-approved**:
An Approval Request whose Policy Condition did not match: stored as `approved` with no Decision, webhook fired at once, never pushed to a phone and never listed in Activity.
_Avoid_: Skipped, bypassed, silent approval

**Console**:
The desktop web app (`apps/dashboard`) where admins configure Policies, Groups, People, Systems and Settings. Configuration only — it never decides an Approval Request, and never will (ADR-0002). Decisions happen on the phone, always.
_Avoid_: Dashboard (in new prose; the code path is still `apps/dashboard`), admin panel

**Site**:
The public marketing page at quirna.com (`apps/site`): the product story, the walkthrough, pricing and the "Start free" / "Sign in" links into the Console. Never signed in, never touches an Organization.
_Avoid_: Landing (informal only), homepage, website

**Waitlist**:
A prospect's name, email and company left to be contacted for early access (`POST /v1/waitlist`). Not a User and not scoped to any Organization. The Site no longer has a form for it (ADR-0022); the endpoint remains. The Console's "Request beta access" buttons write the same table for a signed-in User, email taken from the session, `source` = `console:ios`, `console:android` or `console:ios+android` (ADR-0033).
_Avoid_: Lead, signup (that is creating an Organization), subscriber

**System**:
A calling service registered in the Console: a name, an Identifier, an Environment, the Kinds it may request, and one API Key shown once at registration or rotation. "Requests 30d" counts what it created.
_Avoid_: Agent (in prose — a System may be an agent), integration, client, key alone

**Kind**:
A string label for the type of action being approved (for example `refund`, `treasury.withdraw`). Used to look up a Kind Policy, else the default Policy. The phone shows it humanised (`Treasury withdraw`).
_Avoid_: Type, action type

**Tier**:
Risk level of an Approval Request: `routine`, `elevated` or `critical`. Set on the Policy; a caller may raise it per request, never lower it. Drives the colored chip and push priority on the phone.
_Avoid_: Severity, priority (that is the push field), risk level (informal only)

**Environment**:
Deployment label (`Production`, `Staging`, `Sandbox` — the Organization's list lives in Settings). A caller attaches one to an Approval Request; a Kind Policy may be scoped to one, and a Policy scoped to "All" is the fallback for that Kind. A System also declares the Environment it runs in.
_Avoid_: Env (in prose), stage

**Requester Name**:
Display name of who or what asked (`Treasury Agent`). Caller-provided; falls back to the org User with that id/email, then to a humanised email local part. Distinct from Requester, which is the id used for eligibility.
_Avoid_: Agent name, author

**Record**:
The Console's first page: every Approval Request of the Organization, newest first, with its outcome, requester, Policy, signatures and time, and a drawer with the Decisions and the request's identifiers. Read-only for every Role. The evidence export starts here.
_Avoid_: Reports, audit log (that is `audit_events`), history

**Activity**:
The phone's list of terminal Approval Requests the User was nominated for or decided on, with the outcome and their own Decision. Not the dashboard's Approvals table.
_Avoid_: History, log, audit (audit is the server-side event table)

**Receipt**:
Full-screen “Approved / Rejected” confirmation shown on the phone right after a Decision, with the action title and timestamp.
_Avoid_: Success screen, toast

**Approval Request**:
A pending or terminal ask created by a calling system. Carries Kind, identifiers, message, requester, and a snapshot of Policy at create time.
_Avoid_: Ticket, task, approval (alone — say Approval Request when ambiguous)

**Decision**:
One User’s approve or reject on an Approval Request. Any eligible reject terminals the request; approvals count toward quorum.
_Avoid_: Vote (except informally), signature

**Requester**:
The caller-supplied id (often an email) of who initiated the action. Used for eligibility when the Policy disallows requester self-approval.
_Avoid_: Originator (except in older docs)

**API Key**:
The secret behind a System. Stored hashed with a visible prefix; the full secret is shown only when the System is registered, rotated, or at signup.
_Avoid_: Token (prefer Session Token or API Key)

**Session**:
Dashboard or mobile auth after OTP or Enroll Link. Bearer token for human APIs. On mobile, a Session stays on the device; opening the app later uses biometric unlock, not a new OTP.
_Avoid_: Cookie login

**Enroll Link**:
App deeplink (`quirna://login?token=…`) emailed so a User can open the mobile app. Not a dashboard OTP.
_Avoid_: Invite token (legacy CLI/mobile claim path still exists), magic link alone

**OTP**:
Six-digit code emailed for dashboard sign-in (every visit) and first-time mobile enroll on a phone. Single-use. Not the Passcode.
_Avoid_: TOTP (informal), Passcode

**Passcode**:
Six-digit number the User sets on their phone after enroll. Fallback for unlocking and for signing a Decision when biometrics are unavailable or cancelled. Stored only on the device; never emailed and never sent to the API.
_Avoid_: OTP, password (informal), device passcode (the phone’s own unlock)

**Hold to confirm**:
The press-and-hold (900 ms) gesture on Approve / Reject that starts biometric verification. Releasing early cancels; nothing is sent before verification succeeds.
_Avoid_: Long press (informal), swipe

**Plan**:
The rung of the ladder an Organization is on — Free (3 Approvers, 2 Kind Policies beside the default, 100 requests per rolling 30 days) or Team (USD 18 per Approver per month, unlimited, plus signed export). Priced per Approver, never per request. Entitlements are decided only in `apps/api` (`plans.ts`); the Console and the phone display them, never check them. A canceled Team subscription keeps Team until the paid period ends (`plan_ends_at`), then applies Free limits; `past_due` keeps Team limits and never blocks a request. The requests limit is a soft cap: past it the Approval Request is still created and the Admins are told once per window (Console banner, email); it is never auto-approved. Ten times the limit is an abuse guard that refuses with `429`, not a billing line.
_Avoid_: Tier (that is risk level), subscription (that is Polar's object), pro/premium
