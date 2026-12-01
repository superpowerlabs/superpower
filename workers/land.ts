/**
 * ═══ ACCEPTED WORK, BROUGHT INTO THE PROJECT ═══
 *
 * Before this, the owner's Accept only marked a task done: the run's branch stayed where it was, and the first
 * customer run found "done" with nothing in the code. Now, every few seconds, the back looks for tasks that are done
 * and whose run's branch (superpower/<board>-<id>, workers/folder.ts) has commits the project's branch has not:
 *   - it merges the branch into the project's branch (its `branch`, main unless set), in the project's own copy when
 *     that copy is on that branch with nothing unsaved, else in a short-lived work copy of its own; a merge that does
 *     not go cleanly is undone, and a new task is made to bring the work in, saying where it clashed;
 *   - it notes "Brought into main as <commit>" on the task;
 *   - when the project has a remote, the push waits for the owner: a card on the task, "Push" or "Not now". Only the
 *     owner's "Push" pushes, the project's branch to origin, once; "Not now" leaves it (the next Accept asks again).
 * The worker already refused a done report that was not committed or no longer merged (folder.ts notReadyToLand), so
 * a clash here means the project's branch moved after the review.
 * What it has done is one file in the install's data folder, written whole.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { boardClient, type Transport, type WireTask } from "../core/index.ts";
import { readJsonOr, writeJsonSafe } from "../common/files.ts";
import { landingBranch, taskBranch } from "./folder.ts";

/** Per task: the commit it was brought in as (or "nothing" when its branch had nothing new), the push card, and what came of it. */
type Landed = { since?: number; tasks?: Record<string, { landed?: string; into?: string; askedPush?: string; pushed?: string; held?: string; clash?: number }> };
type Saved = NonNullable<Landed["tasks"]>;

export interface LandingProject { code?: string; into: string; name: string }
export interface Landing { stop(): void; once(): Promise<void> }

const git = (cwd: string, args: string[]) => {
  const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
  return { ok: r.status === 0, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
};
const isGit = (f: string | undefined): f is string => !!f && existsSync(f) && git(f, ["rev-parse", "--is-inside-work-tree"]).out === "true";

/** Merges `branch` into `into` for the code at `code`: the commit it made, or the files it clashed on. */
export function mergeInto(code: string, branch: string, into: string, message: string, work: string): { commit: string } | { clash: string[] } | { wait: string } {
  const here = git(code, ["rev-parse", "--abbrev-ref", "HEAD"]).out;
  const unsaved = git(code, ["status", "--porcelain", "--untracked-files=no"]).out;
  const who = ["-c", "user.name=Superpower", "-c", "user.email=superpower@localhost"];
  const run = (cwd: string) => {
    const m = git(cwd, [...who, "merge", "--no-ff", "-m", message, branch]);
    if (m.ok) return { commit: git(cwd, ["rev-parse", "--short", "HEAD"]).out };
    const files = git(cwd, ["diff", "--name-only", "--diff-filter=U"]).out.split("\n").filter(Boolean);
    git(cwd, ["merge", "--abort"]);
    return { clash: files.length ? files : [m.err.split("\n")[0] || "the merge failed"] };
  };
  if (here === into) {
    if (unsaved) return { wait: `your copy of ${into} at ${code} has changes not saved` };
    return run(code);
  }
  /** The owner's copy is on another branch: merge in a work copy of `into` of its own, then let it go. */
  const tmp = mkdtempSync(join(work, "land-"));
  rmSync(tmp, { recursive: true, force: true });
  const add = git(code, ["worktree", "add", "-q", tmp, into]);
  if (!add.ok) return { wait: `${into} could not be opened to bring the work in (${add.err.split("\n")[0]})` };
  try { return run(tmp); } finally { git(code, ["worktree", "remove", "--force", tmp]); }
}

/** `mayPush` says whether the one who pressed "Push" is the owner: nobody else's press pushes. */
export function startLanding(board: string, wire: Transport, o: { projectOf: (project: string | undefined) => LandingProject | undefined; mayPush: (by: string | undefined) => boolean; work: string; file: string }, log: (line: string) => void = () => {}, everyMs = 10_000): Landing {
  const { projectOf, mayPush, work, file } = o;
  const read = boardClient(board, wire, { log });
  const by = "superpower";
  let busy = false;

  async function one(saved: Saved, t: WireTask): Promise<void> {
    const key = String(t.id), s = saved[key] ?? {};
    const setup = projectOf(typeof t.project === "string" ? t.project : undefined);
    if (!setup || !isGit(setup.code)) return;
    const p = { ...setup, into: s.into ?? landingBranch(setup.code, setup.into) };
    const code = setup.code, branch = taskBranch(board, t.id);
    if (!s.landed) {
      if (!git(code, ["rev-parse", "--verify", "-q", `refs/heads/${branch}`]).ok) { saved[key] = { landed: "nothing" }; return; }
      if (git(code, ["rev-list", "--count", `${p.into}..${branch}`]).out === "0") { saved[key] = { landed: "nothing" }; return; }
      mkdirSync(work, { recursive: true });
      const r = mergeInto(code, branch, p.into, `${t.title} (#${t.id}, accepted)`, work);
      if ("wait" in r) {
        if (s.held !== r.wait) { await read.note(t.id, by, "finding", `Not brought into ${p.into} yet: ${r.wait}. It is brought in as soon as that is sorted.`); saved[key] = { ...s, held: r.wait }; }
        return;
      }
      if ("clash" in r) {
        const made = await read.create({
          title: `${p.name}: bring #${t.id} into ${p.into}`, project: typeof t.project === "string" ? t.project : undefined, by, reviewBy: "user",
          description: `#${t.id} ("${t.title}") was accepted, but its branch ${branch} no longer merges cleanly into ${p.into}: they clash in ${r.clash.join(", ")}. In your folder, run \`git merge ${branch}\`, settle each clash keeping what both sides meant, run the checks, and commit. Nothing is pushed.`,
        });
        await read.note(t.id, by, "finding", `Not brought into ${p.into}: it clashes with what is there now (${r.clash.join(", ")}). Nothing was changed; #${made.id} brings it in.`);
        saved[key] = { landed: "clash", clash: made.id };
        log(`landing: #${t.id} clashes with ${p.into}; made #${made.id}`);
        return;
      }
      saved[key] = { landed: r.commit, into: p.into };
      log(`landing: #${t.id} brought into ${p.into} as ${r.commit}`);
      const remote = git(code, ["remote", "get-url", "origin"]);
      const ahead = remote.ok ? git(code, ["rev-list", "--count", `origin/${p.into}..${p.into}`]) : { ok: false, out: "" };
      if (!remote.ok) { await read.note(t.id, by, "decision", `Brought into ${p.into} as ${r.commit}. This project has no remote, so there is nothing to push.`); return; }
      const q = await read.note(t.id, by, "decision", `Brought into ${p.into} as ${r.commit}.`).then(() => wire.call("task.ask", {
        id: t.id, agent: by, to: "user", about: `#${t.id} "${t.title}" is in ${p.into} on this machine (${r.commit}).`,
        known: `${p.into} is ${ahead.ok ? `${ahead.out} commit${ahead.out === "1" ? "" : "s"}` : "some commits"} ahead of GitHub. Nothing goes out without your press.`,
        question: `Push ${p.into} to GitHub now?`, options: ["Push", "Not now"], default: "Not now: it stays on this machine",
      })) as { id: string };
      saved[key] = { ...saved[key], askedPush: q.id };
      return;
    }
    if (s.askedPush && !s.pushed) {
      const q = t.questions.find((x) => x.id === s.askedPush);
      if (!q?.answer) return;
      if (!mayPush(q.answeredBy)) { saved[key] = { ...s, pushed: "not the owner" }; await read.note(t.id, by, "finding", `Not pushed: "${q.answer}" was pressed by ${q.answeredBy ?? "someone"}, and only the owner's press pushes.`); return; }
      if (!/^push$/i.test(q.answer.trim())) { saved[key] = { ...s, pushed: "not now" }; await read.note(t.id, by, "decision", `Not pushed. ${s.into ?? p.into} stays on this machine; the next Accept asks again.`); return; }
      const into = s.into ?? p.into;
      const r = git(code, ["push", "origin", `${into}:${into}`]);
      saved[key] = { ...s, pushed: r.ok ? "pushed" : "failed" };
      await read.note(t.id, by, r.ok ? "decision" : "finding", r.ok ? `Pushed ${into} to GitHub, as ${q.answeredBy ?? "the owner"} pressed.` : `The push of ${into} did not go through: ${r.err.split("\n").slice(-1)[0] || "no words"}. Nothing else was tried.`);
      log(`landing: #${t.id} push ${r.ok ? "done" : `failed: ${r.err}`}`);
    }
  }

  async function once(): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      const all = readJsonOr<Landed>(file, {});
      /** Work accepted before this install brought work in is left as it was: nothing old is merged by surprise. */
      if (all.since === undefined) all.since = Date.now();
      const saved: Saved = all.tasks ?? (all.tasks = {});
      const before = JSON.stringify(all);
      for (const t of await read.tasks({ whole: true })) {
        if (t.status !== "done" || t.updatedAt < all.since) continue;
        const s = saved[String(t.id)];
        if (s && s.landed && (s.landed === "nothing" || s.landed === "clash" || !s.askedPush || s.pushed)) continue;
        try { await one(saved, t); } catch (e) { log(`landing: #${t.id}: ${(e as Error).message}`); }
      }
      if (!existsSync(file) || JSON.stringify(all) !== before) writeJsonSafe(file, all);
    } catch (e) { log(`landing: ${(e as Error).message}`); } finally { busy = false; }
  }

  const timer = setInterval(() => void once(), everyMs);
  void once();
  return { stop: () => clearInterval(timer), once };
}
