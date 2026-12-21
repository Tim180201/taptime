# Taptura Backend API — C3C/C3E1/C3E2 and offline synchronization transport

This private Node 24 workspace exposes the authenticated product API, the three fixed C3C
administration capabilities, the separately bounded C3E1/C3E2 operations and the complete offline
synchronization boundary:

```text
GET  /v1/session
POST /v1/scan-context/resolve
POST /v2/scan-context/resolve
POST /v3/scan-context/resolve
  { organizationId, sunProof: { k, e, c } }
POST /v1/lifecycle-events
POST /v1/lifecycle-events/deferred
POST /v1/offline-capture-leases
  { commandId, installationBinding, lookupKey }
POST /v1/offline-capture-leases/page
  { leaseId, cursor, limit }
POST /v1/lifecycle-events/offline
  { organizationId, expectedMembershipId, leaseId, leaseItemId, installationBinding,
    deviceSequence, provenanceVersion, clock, workEvent, receipt }
POST /v1/lifecycle-events/reconcile
  { workEventIds }

POST /v1/administration/month-close/query
POST /v1/administration/month-close
  { expectedMembershipId, month, cursor }
POST /v1/administration/customers
  { expectedMembershipId, commandId, displayName }
POST /v1/administration/nfc-tags/provision
  { expectedMembershipId, commandId, customerId, displayName, canonicalPayload }
POST /v3/administration/nfc-tags/inspect
  { expectedMembershipId, canonicalPayload }
POST /v1/administration/nfc-tags/sun/start
  { expectedMembershipId, nfcTagId, uid }
POST /v1/administration/nfc-tags/sun/step
  { expectedMembershipId, nfcTagId, uid, sessionId, round, responses }
POST /v1/administration/nfc-tags/reassign
  { expectedMembershipId, commandId, nfcTagId, expectedActiveAssignmentId, targetCustomerId }
POST /v1/administration/setup-projection
  { expectedMembershipId, cursor, limit }
POST /v1/administration/employee-invitations
  { expectedMembershipId, commandId, displayName }
POST /v1/administration/employee-memberships-projection
  { expectedMembershipId, cursor, limit }
POST /v1/employee-enrollment/redeem
  { commandId, invitationSecret }

Authorization: Bearer <Supabase access token>
```

On `GET /v1/session`, send `Accept: application/vnd.taptime.mobile-session.v5+json` for the
v4 fields plus `displayName`. It is the current membership's name (up to 120 Unicode code points)
or `null`. Only v5 uses the read-model pool for the session projection. After the identity resolver
sets the transaction-local actor, the employee role reads that membership by ID under self-only RLS.
Keep the name out of logs. Responses vary by `Accept` and are never cached. Versions 1–4 retain
their exact response shapes. An unknown media type returns v1. The app retries v4 and then v3
on a v1 response and uses the confirmed email when the name is unavailable.

Scan context v3 accepts a positive integer version and uppercase hex strings of 32 and 16
characters. Inside the authenticated read session it decrypts the card ID and returns the same
assignment, tag and subject as v2, scoped to the current organization. Missing or inaccessible
assignments return 404 (not_found). Identical IDs resolve only to the caller's own assignment.
Malformed input returns 400 (invalid_request), unknown versions 400 (sun_version_unknown)
and missing server keys 503 (sun_not_configured). Only capture verifies the signature and
consumes the counter. Never log the link, ID or proof.

A connected mobile client posts a new NFC receipt with v3 lease provenance and sunProof
to /v2/lifecycle-events. This additional exact request shape uses the queue's response
(including sequence and archive status) and disallows historical counters. The canonical
v2 request remains supported. Offline delivery and retries post the same queued bytes to
/v6/lifecycle-events/offline. The v1 restore envelope includes the original proof inside
evidence and binds it to the digest. The client never resubmits a tap as a new event.

Administration JSON is exact and bounded. Its UUID inputs must already be canonical lowercase text.
The expected Membership in the body is only a narrowing value: the server derives and locks the
current User, Organization, Membership and Administrator role. The lifecycle
`X-TapTime-Expected-Membership-Id` header is rejected on every administration route, so the body is
the single narrowing source.

For setup only, administrator inspection v3 returns `status`, `cardKind`, `nfcTagId` and
`activeAssignmentId`. Unknown and other organizations’ cards have all three data fields null.
An unassigned card retains its kind and ID. Reuse an unassigned SUN card without writing or
starting another setup session. An active SUN card at the same target is already set up.
The ordinary v1 and v2 inspection contracts are unchanged.

For SUN setup an administrator presents a registered UID tag and its 14 uppercase hexadecimal
UID digits. Both routes authenticate each round, check the tag in the current organization and
share the general API budget per authenticated membership. The server returns `commands` with
a session ID, round and ordered array of hex APDUs. Send them in order and return one hex reply
per command. The session expires after 60 seconds and allows up to 40 rounds. Starting again
reads the card and resumes any unfinished work. A successful response contains only
`{"status":"succeeded"}`. The booking transaction records the administrator, card and probe
counter. After booking, a fresh tap is required for capture.

On first setup, the public factory key allows an observer of that exchange to recover that
card’s keys and the shared metadata key for the version (D-204). Setup is restricted to
administrators during the pilot. The server derives individual card keys with the organization
from the authenticated membership (D-205). A card personalized for one organization fails
authentication in another. Keep APDUs, tag replies, proofs and keys out of client diagnostics.

The process owns ten PostgreSQL pools with ten distinct runtime login names:

- session: exactly `taptime_identity_resolver`;
- read model: `taptime_identity_resolver`, `taptime_employee` and `taptime_administrator`, with a
  read-only tenant transaction;
- lifecycle: `taptime_identity_resolver` and `taptime_server_lifecycle`;
- administration: only `taptime_identity_resolver` and `taptime_admin_setup`;
- Employee invitation/projection: only `taptime_identity_resolver` and
  `taptime_employee_invitation_creator`;
- pre-Membership redemption: only `taptime_employee_enrollment_redeemer`;
- NFC reassignment: only `taptime_identity_resolver` and `taptime_assignment_reassigner`;
- offline lease issue/page: only `taptime_identity_resolver` and
  `taptime_offline_lease_issuer`;
- offline lifecycle ingestion: only `taptime_identity_resolver` and
  `taptime_offline_event_ingestor`;
- offline reconciliation: only `taptime_identity_resolver` and
  `taptime_offline_reconciliation_reader`.

The runtime rejects duplicate database usernames. To prevent `node-postgres` query parameters from
silently replacing a login, endpoint, startup role or timeout, only TLS-related URL parameters are
accepted. Every administration operation receives the HTTP operation deadline, while its database
coordinator enforces transaction, statement and lock bounds before the HTTP timeout can be reported.
Infrastructure failures are generic; tokens, request bodies, database URLs, passwords and provider
or database errors are never diagnostic data.

The API allows 300 requests per minute per verified account (issuer and subject across tokens
and addresses) and 3,000 total requests per address. Before verification, each request reserves
one of 300 anonymous slots per address. A valid JWT releases the slot before tenant lookup.
Rejected or incomplete checks, unknown paths under registered API versions and lock-screen
actions without JWTs use that lower budget. Requests can be throttled while all slots are in use.
The stricter address limits for redemption, invitations and operator routes still apply.
Health checks use no API budget. The limiter keeps only ephemeral HMACs of addresses and account
identifiers. The process removes windows after one minute or on shutdown. They are never persisted
or sent to diagnostics. The process bounds active windows and fails closed until the earliest
window expires instead of growing without limit. Production uses
`TAPTIME_CLIENT_ADDRESS_MODE=trusted_proxy`: Caddy
overwrites both `X-Forwarded-For` and `X-TapTime-Proxy-Secret`, while the API rejects forwarded
addresses without the matching proof. Local direct access must explicitly use
`TAPTIME_CLIENT_ADDRESS_MODE=direct`; in that mode forwarded headers are ignored.

The managed-runtime entry point requires:

```text
TAPTIME_SESSION_DATABASE_URL
TAPTIME_READ_MODEL_DATABASE_URL
TAPTIME_LIFECYCLE_DATABASE_URL
TAPTIME_ADMINISTRATION_DATABASE_URL
TAPTIME_EMPLOYEE_INVITATION_DATABASE_URL
TAPTIME_EMPLOYEE_ENROLLMENT_DATABASE_URL
TAPTIME_REASSIGNMENT_DATABASE_URL
TAPTIME_OFFLINE_LEASE_DATABASE_URL
TAPTIME_OFFLINE_EVENT_DATABASE_URL
TAPTIME_OFFLINE_RECONCILIATION_DATABASE_URL
SUPABASE_ISSUER
TAPTIME_CLIENT_ADDRESS_MODE              # direct or trusted_proxy
TAPTIME_MAX_CONNECTIONS                  # PostgreSQL max_connections, supplied by Compose
PORT                                      # optional, default 3000
```

In trusted-proxy mode, both Caddy and the API read the same canonical 43-character base64url
secret from `/run/secrets/taptime_proxy_shared_secret`. On the server, Compose mounts the
root-owned source `/opt/taptime/secrets/proxy-shared-secret`. The source file must contain exactly
the value for 32 random bytes, with no trailing newline.

Local C2 regression tests use disposable PostgreSQL 17 data, local asymmetric JWKS infrastructure
and synthetic-only `C2_*` variables. The isolated administration and offline-synchronization
workspaces own their database, authority, receipt, audit, reconciliation and concurrency
integration matrices; this workspace owns the exact HTTP surface, status mapping, header/body
hardening, deadline propagation and runtime composition.

Production secrets/data and the production release remain separate gates.

Run after building the administration and offline contracts plus Core, schema, identity,
read-model, lifecycle, administration and offline-synchronization dependencies:

```bash
npm run typecheck --workspace=@taptime/backend-api
npm test --workspace=@taptime/backend-api
npm run build --workspace=@taptime/backend-api
```

## Monthly close

Both POST routes require an active administrator of the current organization. Send the exact membership,
a Berlin calendar month in `YYYY-MM` and `cursor: null`. Use the returned `nextCursor` only with
`/v1/administration/month-close/query`. Pages include up to 50 corrections. For long lists of blockers
or overlaps, follow each optional `nextNoticeOffset` as `noticeOffset` with the same month and correction cursor
on the query route. Append only the blockers and overlaps from these pages. The response has
`status: "ready"`, eligibility, blockers by person and month, overlap names, `closedThrough` and a nullable
`closed` receipt. Only the receipt confirms a close. Retrying the same month returns its existing receipt.

When overlaps exist, the response includes an opaque `overlapVersion` for the entire list.
Check that it stays the same across notice pages. Send the displayed version only on the close
request. Omitting it means no overlaps were displayed. If the affected people have changed under
the lock, the month remains open. Show the updated notices before retrying.

The first close includes all earlier months, their overlaps and unresolved cases. Subsequent closes advance one month.
The effective start determines the month, including for overnight shifts. A close freezes net seconds per
person and the distinct person count. Payroll continues to export effective times. Corrections record the
per-month delta after clipped breaks, including both sides of a move. An administrator creates the immutable
closing record. It is removed only with the organization. There is no reopen operation.

Migration 082 serializes writes against closing in READ COMMITTED. The existing time-review reader and
writer use separate functions. A blocked edit returns the existing `outside_window` or `reason_required`
result. Offline evidence remains durable with the internal review reason `month_closed`. Submission, retries
and reconciliation expose `review_pending` with `automatic_window_elapsed` to installed clients.

The old v1/v2 online endpoints defer new evidence more than five minutes old. An existing event and receipt
are matched first. A legacy queued submission has no reliable queue flag. Its archived acknowledgement
remains HTTP 202 with exactly `status: "deferred"`, `evidenceStored: true`, `workEventId`, `receiptId` and
`idempotentRetry`. The v2 lease envelope still follows offline sequence and reconciliation rules.
