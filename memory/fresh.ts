/**
 * ═══ A NEW PERSON'S SECOND BRAIN ═══
 *
 * `superpower init` makes the vault a new person starts with: the folders of DEFAULTS.vaultFolders, each with a README
 * saying what goes in it, an index.md at the top, and a first note in about/ from their answers to a few questions (who
 * they are, what they are building, what matters, their goals). The team reads that note first on every run that
 * matches it. Optionally the vault is kept in git (a first commit) and linked to their own private repository (never
 * pushed from here). A folder that already holds notes is left exactly as it is: an existing vault keeps its layout.
 *
 * Research notes land in research/ (notes.ts) and are listed in index.md under the line RESEARCH_LIST marks.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { writeTextSafe } from "../common/files.ts";
import { dayOf } from "../common/time.ts";
import { DEFAULTS } from "../config/index.ts";
import { vaultCommit } from "./vaultGit.ts";

/** What the person says about themselves, for the first note. */
export interface AboutAnswers { name: string; building?: string; matters?: string; goals?: string }
export interface FreshOptions { git?: boolean; remote?: string; timeZone: string }
export interface FreshResult { made: boolean; files: string[]; git: string; why?: string }

/** The line in index.md the research list follows (notes.ts adds each note under it). */
export const RESEARCH_LIST = "<!-- research notes, newest first -->";
export const ABOUT_NOTE = "about/me.md";

/** True when the folder holds any note already (a Markdown file anywhere but in dot folders). */
export function holdsNotes(folder: string): boolean {
  if (!existsSync(folder)) return false;
  const walk = (dir: string): boolean => readdirSync(dir).some((name) => {
    if (name.startsWith(".")) return false;
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : name.endsWith(".md");
  });
  return walk(folder);
}

/** A remote a person may link: an address git can push to, not a bare word. */
export function remoteProblem(remote: string): string | null {
  return /^(https:\/\/|ssh:\/\/|git@)[^\s]+$/.test(remote) ? null : `"${remote}" is not a repository address git can use (it starts with https://, ssh:// or git@)`;
}

const line = (label: string, words: string | undefined) => (words?.trim() ? [`## ${label}`, "", words.trim(), ""] : [`## ${label}`, "", "(not written yet)", ""]);

/** The files of a new vault, by path inside it. */
export function freshFiles(about: AboutAnswers, timeZone: string, now = Date.now()): Record<string, string> {
  const day = dayOf(now, timeZone);
  const folders = Object.entries(DEFAULTS.vaultFolders);
  const files: Record<string, string> = {};
  for (const [folder, what] of folders) files[join(folder, "README.md")] = `# ${folder}\n\n${what}\n`;
  files[ABOUT_NOTE] = [
    "---", `title: ${JSON.stringify(`About ${about.name}`)}`, `date: ${day}`, "tags: [about, goals]", "---", "",
    `# About ${about.name}`, "",
    "The team reads this first. Change it whenever it stops being true.", "",
    ...line("What I am building", about.building), ...line("What matters most", about.matters), ...line("Goals", about.goals),
  ].join("\n");
  files["index.md"] = [
    `# ${about.name}'s second brain`, "",
    "Plain Markdown notes. The team reads the notes that match each ask before it starts, and says which it used.", "",
    "## Folders", "",
    ...folders.map(([folder, what]) => `- \`${folder}/\` ${what}`), "",
    "## Start here", "", `- [[me]] (${ABOUT_NOTE})`, "",
    "## Research", "", RESEARCH_LIST, "",
  ].join("\n");
  return files;
}

/** Makes the vault in `folder` (left as it is when it already holds notes). Gives back what it did. */
export function makeFreshVault(folder: string, about: AboutAnswers, opts: FreshOptions): FreshResult {
  if (holdsNotes(folder)) return { made: false, files: [], git: "left as it is", why: "it already holds notes; its own layout is kept" };
  if (opts.remote && remoteProblem(opts.remote)) throw new Error(remoteProblem(opts.remote)!);
  mkdirSync(folder, { recursive: true });
  const files = freshFiles(about, opts.timeZone);
  for (const [path, text] of Object.entries(files)) writeTextSafe(join(folder, path), text);
  const git = opts.git || opts.remote ? keepInGit(folder, "A new second brain: its folders, index and first note", Object.keys(files), about.name, opts.remote) : "not kept in git";
  return { made: true, files: Object.keys(files), git };
}

/** The vault kept in git: made a git folder when it is not one, `paths` committed, and linked to `remote` when given
 *  (never pushed). Used for a new vault, and when the owner says yes to "keep your notes in git" later. */
export function keepInGit(folder: string, message: string, paths: string[], name: string, remote?: string): string {
  if (remote && remoteProblem(remote)) throw new Error(remoteProblem(remote)!);
  const g = (...args: string[]) => execFileSync("git", ["-C", folder, ...args], { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
  if (!existsSync(join(folder, ".git"))) g("init", "-q");
  if (paths.length) vaultCommit(folder, message, paths, name);
  let git = paths.length ? "kept in git, first commit made" : "kept in git";
  if (remote) { g("remote", "add", "origin", remote); git += "; linked to your repository as origin (nothing pushed)"; }
  return git;
}

/** One part of the about note ("What matters most", "Goals") written with the owner's words, as `superpower init`
 *  wrote it from their answers; committed when the vault is kept in git. */
export function setAbout(folder: string, label: "What I am building" | "What matters most" | "Goals", words: string, name: string): void {
  const file = join(folder, ABOUT_NOTE);
  const text = existsSync(file) ? readFileSync(file, "utf8") : `# About ${name}\n\n`;
  const part = `## ${label}\n\n${words.trim()}\n`;
  const at = new RegExp(`## ${label}\\n\\n[\\s\\S]*?(?=\\n## |$)`);
  writeTextSafe(file, at.test(text) ? text.replace(at, part) : `${text.trimEnd()}\n\n${part}`);
  if (existsSync(join(folder, ".git"))) vaultCommit(folder, `About: ${label.toLowerCase()}`, [ABOUT_NOTE], name);
}
