# Brief requirements, readiness, discussion and unanimous client agreement

December 3, 2026. Additive APP 053–057 migrations; existing routes, roles,
inheritance, design applicability and project milestone rules remain in use.

## Requirement agreement

A root working requirement can be included in the draft brief. Its text, check,
owner, priority, source and space assignments update that draft from the same
requirement record. The document links back to Requirements for these edits;
dependencies and inclusion remain editable in the brief. Removing an item from
the draft does not delete the working requirement. Saved revisions stay fixed.

Working status (Draft/Active/Retired) is separate from client agreement. The
Requirements list and drawer show inclusion, awaiting agreement, agreed content
and changes since agreement. A linked requirement cannot be activated before
its current item and dependencies are eligible. Applying an agreed baseline
requires a fresh content token, acknowledgement and a review note; it preserves
the requirement ID and existing design links.

## Readiness and comments

Leadership review is persisted against the exact edit version and a fingerprint
of the document, attachments, references, clarification threads, active
requirements and spaces. Sending rejects open clarifications, active
requirements without checks, stale linked content and missing/stale review.
A rejected request rolls back its revision and associated evidence.

Requirement comment insert/select policies cover the requirement target only.
They require existing capabilities and genuine authorship, validate reply
parents and retain the restrictive internal/shared audience rules.

## Spaces

Draft leadership can move nested spaces without replacing IDs. Moves reject
cycles, foreign/inactive parents and trees deeper than eight levels. Shared
ordering replaces personal local storage. Optional area/unit, dimensions and
notes appear in the selected space and saved review package.

Deleting a space atomically reparents active children, moves active/draft
requirement assignments and draft item scope to its parent, and archives the
space. A name conflict aborts all changes. Retired records and immutable saved
revisions retain history; the Retired view exposes deleted spaces.

## Client approval policy

Every selected client approver must agree. The roster and each person's
response are retained per revision. The aggregate whole-brief decision is
written only when everyone agrees, or one person requests changes. An item
requires every selected approver's agreement (including whole-brief agreement)
before partial activation. New content, shared context, dependencies or a
changed roster invalidate carried agreement. Approval remains independent of
the requester, permission checked and tied to the current request.

Unavailable approvers can be removed from a draft. Historic single-approver
requests keep their existing policy and evidence.

## Validation

- Local API lifecycle: canonical inclusion/sync, immutable snapshots, guarded
  activation, stable IDs, comment privacy/forged actors/reply targets,
  nested space moves/cycles/shared order/atomic deletion, unanimous whole/item
  decisions, rejection and revision invalidation.
- Desktop and iPad browser lifecycle: nested space creation/move/details/order/
  deletion, posting a comment, canonical editing, two client agreements and
  same-record baseline application.
- Existing partial agreement/dependency/carry-forward/scoped proposal/design
  regression.
- Unit suite, production build, bundle budget and isolated migration replay.

## Remaining boundary

Clients still accept their invitation and use the existing sign-in flow.
Passwordless client access and sending approval reminders by email are not
included. Automatic approval review rejected the proposed passwordless/email
path because it changes an authentication boundary and needs explicit user
authorization. Its draft code was removed. No auth routes, email worker or
provider configuration changed in this release.
