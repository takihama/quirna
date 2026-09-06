# Checkpoint

Soft human-in-the-loop approvals: a calling system asks Checkpoint to pause before a risky action; a human confirms on their phone; Checkpoint tells the caller to execute.

## Language

**Organization**:
The tenant that owns users, groups, policies, API keys, and approval requests. Scoped by `org_id`.
_Avoid_: Tenant, workspace, account

**User**:
A person belonging to one Organization, with a role of Admin or Approver. The same email may belong to multiple Organizations as separate Users.
_Avoid_: Member, account, operator

**Admin**:
A User who may manage people, groups, policies, and API keys for their Organization in the dashboard.
_Avoid_: Owner (except informally for “first signup”)

**Approver**:
A User who may decide Approval Requests they are eligible for. Default role when invited.
_Avoid_: Reviewer, signer

**Group**:
A named set of Users used by a Policy to decide who is nominated to approve.
_Avoid_: Team, role (role is Admin/Approver)

**Policy**:
Rules for an Approval Request: which Group is nominated, how many approvals are required, timeout, and whether the requester may approve. Kind Policies override the Organization default for a given Kind.
_Avoid_: Rule, workflow

**Kind**:
A string label for the type of action being approved (for example `refund`, `treasury.withdraw`). Used to look up a Kind Policy, else the default Policy. The phone shows it humanised (`Treasury withdraw`).
_Avoid_: Type, action type

**Tier**:
Risk level of an Approval Request: `routine`, `elevated` or `critical`. Set on the Policy; a caller may raise it per request, never lower it. Drives the colored chip and push priority on the phone.
_Avoid_: Severity, priority (that is the push field), risk level (informal only)

**Environment**:
Free-text deployment label a caller attaches to an Approval Request (`Production`, `Staging`). Display only; not part of Policy resolution.
_Avoid_: Env (in prose), stage

**Requester Name**:
Display name of who or what asked (`Treasury Agent`). Caller-provided; falls back to the org User with that id/email, then to a humanised email local part. Distinct from Requester, which is the id used for eligibility.
_Avoid_: Agent name, author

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
Org-scoped secret used by the SDK / calling system. Stored hashed; the full secret is shown only at mint/signup time.
_Avoid_: Token (prefer Session Token or API Key)

**Session**:
Dashboard or mobile auth after OTP or Enroll Link. Bearer token for human APIs. On mobile, a Session stays on the device; opening the app later uses biometric unlock, not a new OTP.
_Avoid_: Cookie login

**Enroll Link**:
App deeplink (`checkpoint://login?token=…`) emailed so a User can open the mobile app. Not a dashboard OTP.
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
