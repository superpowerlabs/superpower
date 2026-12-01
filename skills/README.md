# Skills

A skill is a short, tested set of instructions for one kind of work, such as "another product screen change" or "data service deploy". Workers read the skill for their area before they start. Skills are how lessons turn into habits (§8).

There are no skills yet. The first planned one is "another product screen change", because that area already has the most lessons.

## Where a skill comes from

- Every lesson (an owner correction, a rejected review, a failed check, a missed planted fault, rework, a cost spike) is kept in memory with a cause and an area.
- When an area holds about 3 lessons, the skill-writing agent writes or updates that area's skill.
- A skill is the weakest fix. Use it only when a guard in code, a check or a rule cannot catch the mistake (§8 step 3).

## The format

One folder per skill: `skills/<area-name>/SKILL.md`, plus a `tests/` folder holding its test asks. SKILL.md starts with these fields:

```markdown
---
name: shop-screen-change
version: 1
area: another product screen change
---
```

Then these sections, in this order:

1. **When to use it.** The kinds of ask it covers, in the words people use, and the asks it does not cover.
2. **Steps.** What to do, in order. Each step is one action.
3. **Checks.** The checks to run before saying the work is done, with the command for each.
4. **Pitfalls.** Each one is a past mistake, written as: date, what went wrong, the task number, and what to do instead. For example: "25 Nov 2026: For You got a second copy of the chart. Reuse the shared chart."
5. **Test asks.** Asks that replay the old mistakes, each with what a right answer must do. For example: "Build a chart for For You" must reuse the shared chart. They are kept as files in `tests/`.

## The rules

- **A skill is ready only when its test asks pass.** A new skill, or a new version, is kept only after its test asks pass.
- **Every skill is versioned and scored.** The score is counted on the tasks that used it: first-pass approvals, rework and owner corrections.
- **A skill nobody used for 30 days is retired.**
- **Changes go through board tasks.** An agent may propose a change to a skill as a board task. The change is tested against that skill's test asks before it is kept. The learning part never edits a skill file itself.
- **A skill can tighten how work is done, never loosen it.** Anything that loosens a rule, changes what the owner is asked or changes what is spent waits for the owner's yes.
- The instructions of the skill-writing agent and the daily review agent are skills too, kept and scored the same way.
