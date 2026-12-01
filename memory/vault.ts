/**
 * ═══ THE SECOND BRAIN, READ ONLY ═══
 *
 * The owner's second brain is a folder of Markdown notes, often kept in git (named in the install's memory.vault; a new
 * person's is made by memory/fresh.ts). This is the one way the team reads it: the notes that match an ask, searched in
 * the folders the install names (a new vault's own folders unless the install names others), and one note read whole.
 * An empty vault, or one with none of those folders yet, matches nothing: the run is told "none found". Nothing here writes to the vault; the note step (notes.ts) is
 * its one writer, and only once a research task is accepted.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

export interface VaultNote { path: string; title: string; lines: string[] }

/** Words too common to tell notes apart. */
const COMMON = new Set("about after again also because been before being both could does doing each from have having here into just like make more most much need only other over same should some such than that their them then there these they this those through under very want were what when where which while will with would your into onto upon".split(" "));

/** The words of an ask worth looking for: four letters or more, not common, each once. */
export function termsOf(words: string): string[] {
  return [...new Set(words.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !COMMON.has(w)))];
}

const titleOf = (text: string, path: string): string =>
  /^title:\s*"?(.+?)"?\s*$/m.exec(text.split(/^---\s*$/m)[1] ?? "")?.[1] ?? /^#\s+(.+)$/m.exec(text)?.[1] ?? path.replace(/\.md$/, "");

export interface Vault {
  folder: string;
  /** The notes that match `words`, best first, at most `limit`, each with up to three lines that match. */
  search(words: string, limit: number): VaultNote[];
  /** One note, by its path inside the vault. */
  read(path: string): string;
  /** Brings the local copy up to date from its remote, when it has one (the rule's `git pull` first). */
  refresh(): string;
}

export function openVault(folder: string, searchIn: string[]): Vault {
  const root = resolve(folder);
  const inside = (p: string) => { const full = resolve(root, p); if (full !== root && !full.startsWith(root + sep)) throw new Error(`${p} is not inside the vault`); return full; };
  const files = (): string[] => {
    const out: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name.startsWith(".")) continue;
        const full = join(dir, name);
        const st = statSync(full);
        if (st.isDirectory()) walk(full);
        else if (name.endsWith(".md") && name !== "README.md") out.push(full); // a folder's README says what goes there; it is no note
      }
    };
    for (const f of searchIn) { const d = inside(f); if (existsSync(d) && statSync(d).isDirectory()) walk(d); }
    return out;
  };
  return {
    folder: root,
    search(words, limit) {
      const terms = termsOf(words);
      if (!terms.length || limit <= 0) return [];
      const need = Math.min(2, terms.length);
      const found: { note: VaultNote; score: number }[] = [];
      for (const file of files()) {
        const text = readFileSync(file, "utf8");
        const path = relative(root, file);
        const title = titleOf(text, path);
        const low = text.toLowerCase(), head = `${title} ${path}`.toLowerCase();
        const hits = terms.filter((t) => new RegExp(`\\b${t}`).test(low));
        if (hits.length < need) continue;
        const score = hits.length + 2 * terms.filter((t) => head.includes(t)).length;
        const lines = text.split("\n").filter((l) => hits.some((t) => l.toLowerCase().includes(t)) && !/^(title|tags|---)/.test(l)).slice(0, 3).map((l) => l.trim().slice(0, 160));
        found.push({ note: { path, title, lines }, score });
      }
      return found.sort((a, b) => b.score - a.score || a.note.path.localeCompare(b.note.path)).slice(0, limit).map((f) => f.note);
    },
    read(path) { return readFileSync(inside(path), "utf8"); },
    refresh() {
      /** words for the person starting it: a vault outside git is fine, and how to keep a history if they want one */
      if (!existsSync(join(root, ".git"))) return `your second brain at ${root} is ready; it is not kept in git, which is fine (\`git -C ${root} init\` would keep a history of its changes)`;
      const remotes = execFileSync("git", ["-C", root, "remote"], { encoding: "utf8" }).trim();
      if (!remotes) return `your second brain at ${root} is ready, kept in git on this machine only (no copy elsewhere to bring down)`;
      /** a vault just linked to its own repository, nothing pushed yet: nothing to bring down */
      try { execFileSync("git", ["-C", root, "rev-parse", "--abbrev-ref", "@{u}"], { stdio: "ignore" }); } catch { return "linked, but not following a branch there yet; read as it is"; }
      execFileSync("git", ["-C", root, "pull", "-q", "--ff-only"], { stdio: "ignore", timeout: 60_000 });
      return "brought up to date";
    },
  };
}
