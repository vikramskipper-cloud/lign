# CRM rollout notes

The current review scope is the manual CRM workflow and project handoff (Phases 1–2).

## On hold

| Phase | Scope | Pick up later |
| --- | --- | --- |
| 3. Public form and website embed | One revocable enquiry link per workspace, with a hosted form and iframe embed. | Review the manual workflow with the demo studio, then choose a workspace and test the hosted form, embedded form, and revocation. |
| 4. Existing forms and tools | A generic webhook with a workspace-scoped key, source tracking, and idempotent submissions. | Connect a studio’s existing form or automation, then verify field mapping, routing, and retries. |
| 5. MVP rollout review | Exercise manual, embedded, and webhook enquiries through to a draft Brief on desktop and iPad. | Run the studio pilot and sign off on the wider rollout. Include workspace role changes, cross-studio isolation, private references, and failed conversion retries. |

Phases 3–4 are implemented and deployed. All production connections were disabled at handoff. Automated checks covered the CRM handoff, embed, webhook, and access boundaries. The studio pilot and wider rollout review are deferred.
