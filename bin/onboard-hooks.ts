// What the chat side of onboarding (fronts/onboard.ts) needs done that only the start part may do: find the
// problems now, run a problem card's fix, apply an "ask later" answer with the meaning `superpower init` gave it, and
// see whether an ask names an outside service the install does not have.
import { existsSync } from "node:fs";
import { changeOnboarding, install, readOnboarding, services, writeProject, writeTimeZone } from "../config/index.ts";
import type { BoardClient } from "../core/index.ts";
import type { AskKey, OnboardHooks } from "../fronts/onboard.ts";
import { keepInGit, remoteProblem, setAbout } from "../memory/index.ts";
import { fix } from "./onboard.ts";
import { problemsHere } from "./problems.ts";
import { holdWhileSignedOut } from "./signed-out-hold.ts";
import { serviceFound } from "./services.ts";
import { zoneProblem } from "../common/time.ts";

export function onboardHooks(board: BoardClient | null): OnboardHooks {
  return {
    /** the problems found now; Claude signed out holds the team, signed in again lifts that hold */
    async problems() {
      const found = await problemsHere(board);
      try { await holdWhileSignedOut(install(), board, found); } catch { /* no install yet: nothing to hold */ }
      return found;
    },
    fix: (cardId) => fix({ cardId }),
    async answer(key: AskKey, words: string): Promise<string> {
      const inst = install();
      const name = inst.people[inst.owner]?.name ?? inst.owner;
      const vault = inst.memory.vault;
      if (key === "timezone") {
        const zone = words.trim();
        const bad = zoneProblem(zone);
        if (bad) throw new Error(bad);
        if (zone !== inst.timeZone) writeTimeZone(zone);
        return `Time zone: ${zone}${zone !== inst.timeZone ? " (used from the team's next start)" : ""}`;
      }
      if (key === "matters" || key === "goals") {
        if (!words.trim()) throw new Error("there were no words to keep");
        setAbout(vault, key === "matters" ? "What matters most" : "Goals", words, name);
        return `${key === "matters" ? "What matters most" : "Your goals"}: "${words.trim()}", kept in your second brain's about note; the team reads it first`;
      }
      if (key === "backup") {
        if (!/git/i.test(words)) return "Your notes stay on this computer, not in git. Say \"keep my notes in git\" any time";
        return `Your notes are ${keepInGit(vault, "Kept in git from Slack", existsSync(vault) ? ["."] : [], name)}`;
      }
      if (key === "backup-remote") {
        if (/^leave$/i.test(words.trim())) return "Your notes stay on this computer";
        const bad = remoteProblem(words.trim());
        if (bad) throw new Error(bad);
        return `Your notes are ${keepInGit(vault, "", [], name, words.trim())}`;
      }
      if (key.startsWith("service:")) {
        const svc = services()[key.slice("service:".length)];
        if (!svc) throw new Error("that service is not one Superpower knows");
        if (!/^connect/i.test(words)) return `${svc.title} not connected. Ask again any time`;
        const project = readOnboarding().welcome?.project ?? Object.keys(inst.projects)[0]!;
        const have = inst.projects[project]?.services ?? [];
        if (!have.includes(svc.name)) writeProject(project, { services: [...have, svc.name] });
        /** the app on this computer opens Connected services at it (its status carries the press) */
        changeOnboarding((x) => { x.openService = { id: svc.name, at: Date.now() }; });
        return `${svc.title} is now on ${project}'s list. Superpower opened on your computer at ${svc.title}: connect it there (its key is made at ${svc.page}). Never paste a key in chat`;
      }
      throw new Error(`there is no question "${key}"`);
    },
    async serviceNamed(words, project) {
      const inst = install();
      const have = inst.projects[project]?.services ?? [];
      for (const s of Object.values(services())) {
        if (s.kind !== "key" || have.includes(s.name)) continue;
        const names = [s.name, s.title.split(/[ (]/)[0]!].map((n) => n.toLowerCase().replace(/[^a-z0-9 ]/g, ""));
        if (!names.some((n) => n && new RegExp(`\\b${n}\\b`, "i").test(words))) continue;
        if ((await serviceFound(s, inst)).state !== "connected") return { name: s.name, title: s.title };
      }
      return null;
    },
  };
}
