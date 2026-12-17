# Independent Review assessment

This file alone owns Review. Load `agent-review/SKILL.md` first; Review dispatch and assessment also require `agents/references/advisory.md`.
Review judges evidence and gives concrete corrections/decisions; it is not a permission
ballot or an intermediate micro-assessment. The parent owns delivery.

## Pi parent: Review preflight

A failed Planning run is not a failed Review. Evaluate a separately requested Review against its own prerequisites; carry forward evidence of a shared blocker, not the Planning status. If eligible, dispatch a fresh Review Oracle without retrying Planning or repeating an unchanged probe.

A write ban does not block an otherwise authorized read-only Review or grant permission to read or disclose. If reads are forbidden, exclude the paths and their contents from the assignment and inherited context, including diffs and logs; have Oracle inspect only the bound, permitted sources. If paths must be technically unreachable, verify the enforced boundary for the actual child before launch without probing forbidden data. Neither a prompt, fresh context, read-only tools nor a separate worktree proves isolation.

Dispatch the eligible Review once all restrictions are met and permitted evidence covers the full requested scope. Otherwise name the controlling restriction and missing boundary or evidence; continue other authorized work without narrowing the Review. For a capability-only request use an authorized non-sensitive fixture under the same restrictions; report the fixture result, not as a project Review. A skipped launch leaves capability untested, not failed.

## Modes and eligibility

- **R1** DELIVERY requires the exact complete unit, contract and immutable snapshot; passing criterion-level execution or faithful static/scenario evidence; integrated non-superseded results; no pending scoped implementation, correction or integration; all required validation passing on that snapshot, including explicitly justified unchanged-input applicability under P11; resolved/revalidated prior blocking findings and no known material in-scope defect; nonblocking advice has a recorded disposition, not mandatory repair. xdev also requires complete todo reconciliation, with only the designated Review-action todo open for the unit being assessed. Leave later-sprint work open and explicitly outside this assessment; it still counts at final closure.
- **R2** STATIC/DESIGN requires identified sources/design scope, authoritative criteria and reviewer evidence, not implementation or passing delivery checks. It is optional and non-gating: one usable pass per coherent unit across snapshots/generations. Never return to a usable pass or substitute it for delivery assessment. After a terminal no-result call, allow at most one unchanged replacement under P21. If it also yields no result, change the mechanism that failed or disclose the missing feedback and continue other work.
- **R3** BLOCKED_REVIEW requires all feasible checks run, authoritative blocked-check evidence and no viable authorized in-scope remedy. It is explicit non-delivery, always has blocking findings and never relaxes readiness, authorization or xdev closure. Never use it to discover remedies or spend a slot early.
- **R4** Incomplete/remediable delivery work returns to authorized repair, discovery or decision advice, not user contact. Advice cannot waive acceptance, validation, snapshot identity or independent delivery assessment.
- **R5** Missing/contradictory context preventing judgment of target, snapshot, material acceptance, integration, pending work or required validation is an unmet precondition, including unestablished evidence provenance, missing required parent media evidence or unavailable explicitly required independent verification. Cosmetic record defects are observations once authoritative evidence fixes material facts.

For requested feedback on work in progress, use one grouped STATIC/DESIGN pass on the named sources;
return actionable findings without a delivery gate or a sign-off round. For an assessment-only request,
a failed required check supports **not ready**; missing required proof supports **readiness not demonstrated**.
Run the permitted checks due for the requested coverage; distinguish a failed check from one you could not run. Report the evidence without editing or spending a DELIVERY call on known failed preconditions. If independent
feedback was requested, provide eligible non-delivery assessment of the gaps or disclose what remains unassessed;
never imply it ran. An affirmative readiness claim requires clear DELIVERY on the integrated candidate.

Oracle independently reads authoritative changed files and validation evidence, names missing
checks and credits their execution owners. The parent's self-check is evidence, not a verdict.
Read a changed file rather than request the same unchanged diff twice.

## Submission and preflight

**Pi exception — explicitly enrolled single-criterion xdev DELIVERY only.** The host builds and sends the entire packet to a fresh, tool-free private Oracle. Its sealed criterion, candidate source, baseline diff (including tests) and raw approved-check evidence replace the assignment/submission template and policy reads for this verifier. Never add `ALREADY VERIFIED`, producer conclusions, tracker, prior verdicts or extra reads. The verifier judges the original outcome from the packet and returns the `oracle-review-result` below, citing packet anchors. Missing coverage or contradictory evidence cannot clear delivery. The parent still owns integration; all other Reviews and lanes keep their usual preflight, submission and evidence rules.

For every other formal Review, bind `ORACLE_ASSIGNMENT` and copy the template below with its
exact labels, sections and order. Fill every field; use N/A only where inapplicable. Fix an
incomplete submission before launch. Use permitted evidence references instead of duplicating
logs. Original instructions, sources and raw evidence precede parent conclusions. Keep historical
submissions as dispatched; apply this template to new calls, including retries.

The parent must personally compare each criterion with the current candidate and its permitted raw
evidence before filling in `ALREADY VERIFIED`. A Worker's summary is not verification: inspect the
output and credit the actual execution owner. Don't repeat a valid run for a parent signature. If due
evidence is missing, run the missing focused check yourself when permitted and feasible; otherwise
record the gap. For STATIC/DESIGN, record a deferred check as `NOT CHECKED` with its due point.
A later live result is outside the static criteria; it remains required for DELIVERY if the contract calls for it.

Group small units that serve the same end-to-end outcome into one Review on the integrated candidate.
Keep unrelated outcomes, incompatible access limits and separately required assessments apart; split
also when later work depends on an earlier decision. Carry forward every covered criterion, finding
and spent dispatch. For authorized repairs, verify the whole correction batch before requesting another
assessment. With no material change after a usable DELIVERY, do not redispatch it for reassurance;
a terminal call with no usable result follows P21/R16.

```text
REVIEW_SUBMISSION
Mode: DELIVERY | STATIC/DESIGN | BLOCKED_REVIEW
Review contract: <exact accessible path + hash>
Objective ID / goal revision:
Unit ID / complete accepted end-to-end outcome:
Covered work: <IDs or names of all included units/tasks and their criterion IDs>
Review ID:
Dispatch ordinal / complete prior dispatch history / recorded owner extension: <or N/A>
Route:
xdev state path / revision / covered sprint and todo IDs: <or N/A>

SNAPSHOT BINDING
<root/base; commit/tree or deterministic manifest + hash; exact Snapshot ID;
paths/status/material modes/byte hashes/deletions/exclusions; product inputs,
integration context and change since prior assessment; output evidence separately>

CONTRACT AND CRITERIA
<contract + hash; acceptance target from `basis.intendedOutcome`; criterion IDs, materiality,
observable expectations, authoritative basis, invariants, original outcome/non-goals, allowed
scope/exclusions; checks due for that target, owner/cadence, evidence and unchanged-input applicability>

RAW EVIDENCE AND LIMITS
<observation | source/inspection or execution owner | exact reference | coverage;
commands/inputs/exits/expected vs actual/raw output; contrary evidence and gaps;
access/modality limits and parent-recorded media/corpus evidence>

ALREADY VERIFIED
| Criterion ID | Check and inputs | Expected | Observed | Status | Execution owner | Evidence inspected by parent |
|---|---|---|---|---|---|---|
| <ID> | <command or scenario> | <required result> | <actual result or gap and reason> | <PASS / FAIL / BLOCKED / NOT CHECKED> | <who ran or inspected; none if not performed> | <bound raw evidence ref, or none and why> |

RECONCILED STATE
<integration/non-superseded results; pending work, defects, validation applicability and every mode-eligibility fact;
material undecided questions; labelled parent interpretations are non-authoritative.
Given ALREADY VERIFIED, what would an independent review of this batch add now? If an authorized
local check or fix would settle the question, start there. A due independent assessment needs no invented question.>

COMPLETE PRIOR-FINDINGS BATCH
<every raw prior result; each finding's requirement/action/disposition:
corrected | rebutted | superseded | outstanding; evidence and supersession mapping;
after a usable DELIVERY: material correction or rebuttal by finding ID and its ALREADY VERIFIED row;
for every redispatch: defect-class mapping, equivalent in-scope paths/stages inspected,
class-level corrections/rebuttals/checks and limits; when R15 applies: earlier correction
failure, changed repair/validation mechanism, intended-path/disabled-feature controls>

REQUEST
Assess this exact current unit against authoritative criteria and independently
judge its approach. What should the parent do next, why, and what result would show it worked?
Return the recommended course, all material findings, prior resolutions and decisions in
one bound result. Parent interpretations do not bound the search.
Do not approve future corrections or claim summaries were directly inspected.
```

- **R6** Before call start, parent preflight checks fields, readable bindings, identity, history, pending work and structural/internal consistency; malformedness requires parsing, not semantic judgment. Settle safety/corpus/provenance dependencies before dispatch, not with a capped intake call.
- **R7** For DELIVERY, finish accepted scope, whole corrections batch and integration before assessing the coherent unit; never dispatch per file, finding, diagnostic or generation. First establish the working intended end-to-end path and complete material acceptance, not fragment polish; an early irreversible/safety/design decision uses bounded Planning or the optional STATIC/DESIGN mode, not premature delivery Review. Independence concerns authorship, not model choice: parent self-review cannot supply independent delivery evidence. If a reviewer's proposed patch is materially used, assign the next DELIVERY to a fresh reviewer who did not author the repair.

## Result

Return exactly one `oracle-review-result`, no verdict/approval line or scalar ballot.
On every Review, recommend what to do next, why, and what observable result would show it worked.
Use `nextActions` to group related fixes in execution order; make each step specific enough
to assign and check without another consultation.
If the cause is uncertain, distinguish observations from hypotheses: recommend the cheapest
check that separates plausible causes and say what to do for each result. If no authorized
remedy remains, name the condition that would unblock the unit instead of assigning infeasible work.

Use this exact result fence and JSON field structure in every mode, with no surrounding prose.
Values below illustrate a finding; use the assigned bindings, applicable fields (R8–R10) and actual evidence.

```oracle-review-result
{
  "mode": "DELIVERY", "reviewId": "<assigned Review ID>",
  "unitId": "<assigned Unit ID>", "snapshotId": "<assigned Snapshot ID>",
  "reasonCodes": [],
  "nextActions": [{
    "kind": "remedy", "owner": "parent",
    "instruction": "Look up the original job before retrying: a timeout can hide a successful submission. If it is still running, follow it instead of submitting a duplicate.",
    "acceptancePredicate": "With the first job still running after a response timeout, process the retry; expect one submission and tracking of the original job.",
    "findingIds": ["<unit>-F001"], "decisionIds": []
  }],
  "preconditions": {"status": "MET", "evidenceRefs": []},
  "criteria": [{
    "id": "C1", "status": "not-satisfied", "evidenceRefs": [], "findingIds": ["<unit>-F001"]
  }],
  "findings": [{
    "id": "<unit>-F001", "blocking": true, "criterionIds": ["C1"],
    "locations": [{"path": "<path>", "lineStart": 1, "lineEnd": 1}],
    "defect": "A retry submits a second job while the first is running, so the same request runs twice instead of once (C1).",
    "evidenceRefs": ["<bound retry trace: two submissions, expected one>"],
    "requiredAction": {
      "instruction": "Prevent a lost response from starting a duplicate job.",
      "acceptancePredicate": "A lost response followed by retry while the original job is active produces no second submission."
    }
  }],
  "priorFindingResolutions": [],
  "coverage": {"inspectedRefs": [], "executionOwners": [], "limitations": []},
  "residualRisks": [],
  "authorDecisionItems": []
}
```

- **R8** Echo assigned mode, Review ID, Unit ID and Snapshot ID verbatim. xdev results carry assigned stateRevision verbatim; non-xdev results omit it. Product bytes cannot identify semantic state. All shown fields/arrays are required, empty rather than fabricated.
- **R9** Preconditions status is MET or REVIEW_PRECONDITION_NOT_MET; unmet status includes that reason code and a blocking finding. Criteria are satisfied/not-satisfied/not-assessed, covering every assigned criterion; unmet material criteria have blocking finding IDs. Every prior finding receives resolved/unresolved/withdrawn/superseded status with evidence; an unresolved nonblocking observation may retain a reasoned defer/reject disposition and does not prevent clear delivery.
- **R10** Every blocking issue has a stable finding ID and current-state evidence tied to a material assigned criterion or required invariant; no demonstrated material consequence means observation/advice, not a blocker. Missing required material validation/evidence or assessment preconditions is itself a material evidence failure, without needing a proven implementation bug. Every requiredAction has a falsifiable acceptance predicate. Deterministic claims require a mechanical predicate naming fixed inputs, a repeatable executable or rule-based static check and its expected result; where judgment is indispensable, name the authoritative criterion, concrete scenario/evidence and observable resolving condition, and explain why a mechanical check alone is insufficient. Oracle repairs incomplete predicates before returning; a non-conforming return is malformed, not delivery evidence, and the parent preserves it rather than inventing or weakening its predicate. No anonymous blocker, unsupported standard, vague “improve” or “ask Oracle again”. Locations use integer lineStart/lineEnd; requiredAction type implementation/validation/evidence/decision is optional.
- **R11** A clear delivery assessment means DELIVERY mode, met preconditions, every material criterion satisfied and no blocking finding; the parent derives it from the result, never requests a ballot. BLOCKED_REVIEW cannot be clear. A deficient delivery assessment has unmet preconditions, unmet/unassessed material criteria or blocking findings.
- **R12** Decisions use the shared structured rationale and remain recommendations, not acceptance criteria. Ordered nextActions cite real findings/decisions and nonempty instructions/predicates. STATIC/DESIGN allows remedy/validate/discover; DELIVERY or BLOCKED_REVIEW with deficiencies allows remedy only; clear DELIVERY allows reconcile only. Remedies cover implementation, validation, evidence repair or decision settlement, not a mandatory implementation over equivalent remedies. Actions are nonempty for deficient/blocked assessments and empty only when no action/advice applies.

Judge the assigned finish line. Only for a named readiness decision (`basis.intendedOutcome` = `readiness: …`), read `agents/references/readiness.md` from the assignment's bound `policyRefs` before assessing it. If missing or stale, request the binding from the parent. A working `DELIVERY` Review judges local acceptance and binding invariants, not release readiness. Put concerns due only at a later stage in `residualRisks`, not blocking findings or required `nextActions`.

Return material findings in one batch; do not repeat a usable assessment for advice or unchanged evidence. A confirmed-terminal call with no usable result may be replaced on the same eligible candidate under P21/R16, retaining history and expenditure. On integration or reuse, match the criteria to the current target; a clear narrower assessment cannot establish a broader one.

Criteria violations are findings. An acceptable-but-improvable or unnecessary approach is
a shared authorDecisionItems recommendation, never an invented blocking defect.
Block on demonstrated material failures against the original outcome, authoritative criteria
or required safety/security/integrity invariants, not hypothetical edge cases, stylistic
preferences or a newly invented standard. Real in-scope security and edge-case failures still
block when their evidence establishes material consequences; working normal flow alone is
not sufficient. Batch findings by shared cause and prioritize outcome/correctness blockers.

For a blocking defect, cite the triggering condition, expected and actual behavior, and the
consequence for the assigned criterion or invariant. When a blocking defect survives a repair,
show what the repair missed and give the smallest case that still fails. In `requiredAction.instruction`,
describe where and how the behavior should change. Put the check and expected result in
`acceptancePredicate`; it must accept an equivalent repair.
If required proof is absent, name the missing check or evidence, not an unobserved defect, and
say how to obtain it. When a shared contract changes, trace it
from its authoritative source to affected consumers within the permitted scope. One broken
consumer demonstrates a failure; passing samples establish only the cases inspected. Record
material coverage limits in `coverage.limitations`. A pre-existing failure still blocks if it
defeats the named target. Attribute introduction or worsening to the change only with
comparative evidence from the baseline or an equivalent source.

When summarizing the Review, the parent leads with the recommended action and why; for an
assessment-only request, report it without executing it. On clear DELIVERY, the next step is
parent reconciliation, not repair; leave `nextActions` empty if there is nothing to cite.
The parent records a reasoned accept/defer/reject disposition for optional advice; that advice
neither obliges another repair cycle nor stales a clear assessment without product changes.
An out-of-scope or newly protected alternative is reported, never performed or assumed.
An unmet-precondition result uses this same shape, with applicable fields and no fabricated
inspection. A malformed result cannot be rescued by its actions.

## IDs, correction and effort

- **R13** Findings use `<unitId>-F001`, F002 and onward. Reuse the prior ID for the same root cause after line movement; never renumber, reset or assign an old ID to a different cause. Allocate new IDs after the highest historical suffix. Generation, snapshot, rename or prose hash never decides semantic identity or resets unit identity, contact allowance or dispatch count.
- **R14** For authorized repair, turn the whole blocking-findings batch into one corrective contract; record optional advice dispositions without mandatory implementation. Before every redispatch, name each prior finding's defect class (shared failure mechanism, not instance/location), identify and inspect equivalent in-scope paths/stages, and record how corrections or evidence-backed rebuttals and class-level checks cover them; justify inapplicability. Repair/self-review/validate locally with due affected checks under V1–V2, then establish every required delivery check on the current snapshot by execution or P11 unchanged-input applicability. Do not rerun expensive unaffected checks merely for another correction or dispatch. Never interleave assessment with partial corrections.
- **R15** On recurrence of a defect class, even under a new finding ID, or after a second deficient whole-unit delivery assessment, stabilize before redispatch. Explain why the previous correction/check missed the class and materially change the repair or validation mechanism to address that cause; another snapshot, additional instances patched or another assessment alone is not a changed strategy. Recheck root causes, equivalent affected paths, induced defects and test adequacy. Executable regressions must execute the intended path and fail with the guard/feature disabled, isolating prior state/retries; static/evidence/judgment repairs must demonstrate detection of the prior failure by repeatable comparison or criterion-grounded adverse scenario. Recurring findings retain history.
- **R16** Ordinary Reviewed units default to at most six DELIVERY/BLOCKED_REVIEW dispatches; STATIC/DESIGN, Planning, Input and Closure are not delivery calls and cannot substitute for them. Treat six as a ceiling, not a target: R15 and P20 permit earlier proportionate unsuccessful settlement when materially distinct recovery is exhausted. Commit expenditure before call start: preflight rejection spends none; every started DELIVERY/BLOCKED_REVIEW call spends one, including cancelled, replacement, malformed and precondition-failed calls. No generation/snapshot/rename/sprint/regrouping/route change resets expenditure; replacements or overlapping/repartitioned units retain spent history for the same unfinished outcome. A route label alone cannot evade this allowance. Genuine xdev escalation requires durable coordination under its route criteria, preserves complete dispatch/finding history and follows xdev progress/recovery rather than inheriting this lifetime numeric limit. This allowance and extension policy does not govern xdev. Independent new ordinary Reviewed outcomes have their own allowance, never fresh slots for an old repair. Only the repository owner, or a human explicitly designated by that owner for this decision, may extend a named ordinary Reviewed unit's limit by an explicit finite added allowance. Before using it, record the exact instruction, authority, unit, added allowance and resulting cumulative limit in the unit's existing assessment history. The parent cannot self-grant, infer or generalize an extension; it changes effort only, not eligibility, findings, validation or independent assessment, and grants no user contact. Later and extended dispatches still require eligibility and R15 stabilization. At exhaustion without a clear delivery assessment retain findings/evidence and explicit unsuccessful non-delivery; finish other ready authorized work, then settle the ordinary Reviewed unit. Never loop through advice/closure to obtain delivery approval, self-approve, request an extension automatically or call the unresolved outcome impossible.
- **R17** Assess the complete current unit on first and subsequent calls, not just old findings. Previously overlooked defects include evidence and the earlier coverage gap. Never block on hypothetical future bytes, absent stale defects, unrelated scope or preferences; genuine new material findings remain required. Replacements assess current bytes independently; unchanged-input evidence survives and evidence-backed rebuttals are not re-litigated.

The parent owns ordinary Reviewed expenditure and explicit unsuccessful non-delivery;
xdev owns its progress/recovery, batching and closure. R14–R15 and independent final delivery
evidence apply to both routes. Record class checks and ordinary Reviewed extensions in
existing evidence/history, not new schema fields.

When reviewing a prompt or skill rewrite, inspect the bound preservation evidence required by `agents/references/prompt-preservation.md` (R18–R20).

Shared contracts cannot substitute for faithful validation or exhaustive discovery.
Persistent loops need improved correction and validation, not additional schema ceremony.
