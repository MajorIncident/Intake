# Staged Case Study: Distributor Complaints (#317)

The first production staged exercise. Authored in `templates/distributor-complaints.json` (`simulation`, version 1) on top of the existing protected Full reference (#361). Engine and release rules: `docs/classroom-staged-simulation.md`; rich-content rules: `docs/classroom-protected-assets.md`.

## Sources and how they were used

| Source | Pages | Used for |
| --- | --- | --- |
| PSDM Instructor Reference Version H, 19 April 2022 (Kepner-Tregoe) | printed pp. 295-302 (Distributor Complaints, Problem Analysis Discovery) | Discovery format, purpose, Program Leader instructions, 45-minute timing, coaching/debrief points, specification teaching notes, sample resolution |
| Same | printed pp. 303-316 (Process Demonstration, parts 1 and 2) | Distinctions and Changes demonstration, possible causes, testing results, MPC by assumption quality, confirmation, Think Beyond the Fix, stakeholder explanation |
| Problem Solving & Decision Making Workbook (participant) | PDF pp. 57-69 (participant PA pp. 3-15) | Learner-visible case facts summarized in the Student blocks |
| KT Application Coach Skill v0.5.1: `case-distributor-complaints.md` and the Problem Analysis references | — | Case teaching anchors, discovery-mode boundary, governed PA mechanics |

The KT Application Coach Skill (demonstration licence, active on authoring date 2026-11-30) was invoked for the named-case guidance.

## Stage map

| Stage | Student release (initial) | Instructor-only content | Source basis |
| --- | --- | --- | --- |
| `dc-discovery` — Discovery: find the cause your way (45 min, editing open in debrief) | Assignment; instructor note on production speed; company; products table; process; shipping table; summarized e-mail table; President's call | Discovery facilitation (clarify only, listen-for points, debrief causes and questions only) | IR pp. 295-298; Workbook PA pp. 3-15 |
| `dc-describe` — Describe and specify the problem | Specification prompt | Blind-specification facilitation; reference specification | IR pp. 297-301 |
| `dc-distinctions` — Distinctions and Changes | Distinctions and Changes prompt | D&C demonstration facilitation; reference Distinctions, Changes and possible causes | IR pp. 300-302, 303-310 |
| `dc-test` — Test possible causes | Testing and MPC prompt | Testing debrief with reference results | IR pp. 300-302, 311-316 |
| `dc-confirm` — Confirm the cause and think beyond the fix | Confirmation prompt | Reference resolution; stakeholder-explanation debrief | IR pp. 302, 311-316 |

There are **no optional releases**: the Instructor Reference states that the sample resolution is for Program Leader reference only and is not to be handed out or shared with learners (printed p. 297); learners see portions of it only through the process demonstrations. All reference-resolution material is therefore Instructor content, which the server never sends to Students.

## Distribution decisions

- Student blocks are short own-words summaries and small fact tables; no long passages or source pages are copied.
- No page images were added. The participant workbook pages carry a per-recipient licensing watermark and a distribution prohibition, so they are not suitable for this repository or the Student bundle. Original exhibits remain the scope of #355.
- The repository is currently public, so the authored text in `templates/distributor-complaints.json` (including Instructor content) is readable on GitHub even though the running app serves it only to the class Instructor.
- A staged Case Study is exercise-only for Students: it is not listed in the Student catalog, its Full payload is refused to Students before, during and after an exercise, it cannot be loaded into workspaces (#343), and it cannot be on the Standalone public allowlist.

## Known follow-ups

- The Full reference's possible causes (#361) list "contamination during shipment/handling" where the official sample resolution tests "dust from windows and fixtures". The staged Instructor content follows the official sample; reconcile the Full source under #348.
- Stage timings other than the official 45-minute discovery are left blank (no official figure).
- Instructor-side rich preview of Student blocks and real multi-device rehearsal on production remain (#340).
