# OpenSetlist workflow

In an OpenSetlist checkout, invoke `$opensetlist-workflow` in Codex or `/opensetlist-workflow` in Claude Code.

## Start or resume

Read [AGENTS.md](../../AGENTS.md), [CLAUDE.md](../../CLAUDE.md), and the owner-local instructions they point to when available. Use those sources for project rules, approval boundaries, and host-specific tools. Resolve task documents and any integration branch policy from the configured tracker. Follow [session state](../session-state.md) for a new ticket requiring PR follow-up, a resumed session, or a managed handoff. When state already exists, read it before acting and continue from the first unmet condition.

- **Bounded change.** For a small fix within an existing contract, record the expected behavior in the existing ticket or task summary. This is enough to define the work and the test.
- **Full change.** For a new public contract, a data migration, a release, or work split across PRs, use the agreed spec and identify each step's acceptance criteria and dependencies. Use the configured wiki tracker when a spec or tickets need publishing.
- **Partial request.** For a question, plan-only request, or review-only request, stop at the requested deliverable. Apply the relevant stages within that scope.

## Stages and completion conditions

| Stage | What to do | Evidence to continue |
| --- | --- | --- |
| **Define** | Restate the desired outcome and the observable acceptance criteria. Look up facts, use a focused prototype for uncertainties that need an experiment, and ask the owner about material product decisions. Use `grilling`, `domain-modeling`, or `prototype` where each applies. | Agreed behavior, scope, and any decisions that still require an answer. Resolve decisions before doing work that depends on them. |
| **Plan** | Split larger changes into independently verifiable slices. Start implementation in an isolated worktree from the freshly fetched approved base, normally `origin/dev`. For changes that require Preview evidence, identify a positive sample up front using [TESTING.md](../../TESTING.md). | Acceptance and test path for each slice, the target branch, and the base SHA when implementation begins. |
| **Build** | Use the normal product entry point and reuse project code. For bugs, reproduce the symptom and identify its cause with `diagnosing-bugs`. Start with a failing test when a reliable, inexpensive test can exercise the behavior, then use `tdd` to prove the fix. | A focused diff and a before-and-after result for the changed behavior, or a concrete reason a baseline was unavailable. |
| **Verify** | Run the applicable [testing commands](../../TESTING.md). Prove the change on the real surface when required, such as a browser for visible behavior or a guarded dev integration for DB behavior. Include a positive control for absence checks. Keep required checks and report-only results distinct. | Commands, outcomes, and links to artifacts tied to the checked head or tree, with skipped or blocked coverage identified. |
| **Review** | Use `code-review` for Standards and Spec against the actual PR base. Pass the agreed acceptance criteria from the ticket, spec, or task summary as the Spec input. Use the independent reviewer required by the owner-local workflow. Verify findings against the code or a reproduction, fix confirmed issues, and check any updated head. | The head each reviewer checked, actual results, and the disposition of each actionable finding. |
| **Ship** | For authorized PR delivery, follow the repository's publish and owner-merge procedure. Confirm the exact merge candidate and run the [read-only dev schema preflight](../../TESTING.md#dev-schema-preflight-before-merge) when handing off a PR to `dev`. After the owner merges, verify the merge and required follow-up checks, update the wiki, and archive evidence before worktree cleanup. On Windows use the [native task runtime](../windows-task-runtime.md). | PR and verified candidate at handoff. Mark done after the owner merge and required evidence are recorded. Production release follows its own approval and workflow. |

Store evidence in the existing task record. When the task uses `session-state`, use it for the exact head, checks, reviews, and retry budget. Refresh the live PR state before retrying a review or handing off the merge candidate. Follow [the heartbeat workflow](../session-state-heartbeat.md) for an already-authorized monitor. On a pause or handoff, record the current branch and head, completed checks, pending approvals, and next action.

## Host-specific tools

- **Claude Code.** Use its local workflow and configured hooks. Use the configured Codex reviewer when an independent review is required.
- **Codex.** Follow `AGENTS.local.md` for the independent Claude reviewer and for the checks that replace Claude Code hooks.
- **Both.** Use `to-spec` for a requested spec, `to-tickets` for ticket breakdown, `wayfinder` for planning across sessions, and `pr` for a PR body. Use OpenSetlist's configured destinations. When a workflow skill is manual-only or absent from the host's selector, read its installed `SKILL.md` as a reference for the authorized deliverable and map its tool calls to the host. Report a required check as blocked if its tool or authorization is missing.
- **Retrospective.** Keep this owner-invoked. Follow the owner-local workflow. If the owner explicitly requests a retrospective on the current host, use its `retro` skill or read the installed skill file if the selector omits it. Prefer an existing test, lint rule, or guard to encode a recurring lesson when the owner wants the correction implemented.

## Sources

- Scope decisions, verifiable slices, independent Standards and Spec review, and retrospective practice. [Matt Pocock's skills](https://github.com/mattpocock/skills)
- Six stages with completion conditions. [Addy Osmani's Agent Skills](https://github.com/addyosmani/agent-skills)
- Verification on the real surface and evidence reviewers can check. [Cursor pstack](https://github.com/cursor/plugins/tree/main/pstack)
