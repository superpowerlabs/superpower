/**
 * The vault's one way to commit: the paths given, with the person's own git name when they have one set, else a
 * stand-in name, so a new machine with no git name still keeps every change. Used by the vault maker (fresh.ts) and the
 * note step (notes.ts). Never pushes.
 */
import { execFileSync } from "node:child_process";

export function vaultCommit(folder: string, message: string, paths: string[], name = "Superpower"): void {
  const g = (...args: string[]) => execFileSync("git", ["-C", folder, ...args], { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
  const who = (() => { try { return g("config", "user.email").trim(); } catch { return ""; } })();
  g("add", "--", ...paths);
  g(...(who ? [] : ["-c", `user.name=${name}`, "-c", "user.email=second-brain@localhost"]), "commit", "-q", "-m", message, "--", ...paths);
}
