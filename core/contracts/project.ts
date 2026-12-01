/**
 * ═══ A PROJECT'S SETUP (architecture §4) ═══
 *
 * The shape of one project in the install file. config reads and checks the file and hands this out; no other part
 * reads settings. Folders, chat places and people are names from the install file, never written into code.
 */
import { DEFAULT_ROUTINES, type Routine } from "./routines.ts";
import type { ProofNeeds } from "./proof.ts";
import type { Rules } from "./rules.ts";
import type { PersonId, ProjectId } from "./task.ts";

export interface ProjectSetup {
  id: ProjectId;
  /** The project's name as people read it ("another product"). Task titles start with it ("another product: …"). */
  name: string;
  /** The owner's goal for the project, in the owner's words: the top of every task's why chain. */
  goal: string;
  /** The manager that runs the project's board, and the board's name. */
  manager: string;
  board: string;
  /** The project's code folders, by a short name ("app", "library"). */
  folders: Record<string, string>;
  /** Where the project talks: a front ("slack") and its channel, by the names the install file gives them. */
  places: { front: string; channel: string }[];
  /** The people who may give it orders, besides the owner. */
  people: PersonId[];
  /** Allowed / Ask first / Off per action; the floors apply whatever this says (rules.ts). */
  rules: Rules;
  /** What a done report's proof must hold besides its checks: planted faults, pictures (reportProblem). */
  proof: ProofNeeds;
  /** Who looks at finished work last. */
  reviewBy: "manager" | "owner";
  /** Spending cap per task, in dollars. */
  budgetUsd?: number;
  /** Where the code lives beyond its folder: the repository, the branch work lands on, the dev site. */
  repo?: string;
  branch?: string;
  devSite?: string;
  /** The project's areas ("chart", "callouts"): a task naming one is filed under it, and so are its lessons. */
  areas?: string[];
  /** Recurring jobs: a name and the time of day they run, in the install's zone ("09:00"). */
  routines?: Routine[];
  /** The outside services its work needs beyond the engine and Slack ("github", "helius"): one file each in
   *  config/services/; `superpower connect` asks for these and `superpower doctor` checks them. */
  services?: string[];
  /** 0 is the most urgent; share is the percent of the team's time it should get. */
  priority?: 0 | 1 | 2 | 3;
  share?: number;
}

/**
 * The engineering rules every project is set up with (architecture §6): deploying waits for the owner's go,
 * spending is off, live data is read only (touching it is off), going live and deleting ask the owner, and changing
 * the scope or loosening a rule asks first. The set-up card always carries all of them.
 */
export const ENGINEERING_RULES: Rules = {
  deploy: "ask-first", spend: "off", "touch-live-data": "off", "go-live": "ask-first", delete: "ask-first", "change-scope": "ask-first", "loosen-rule": "ask-first",
};

/** What the owner gives on the set-up card. */
export interface SetupInput {
  id: ProjectId; name?: string; goal?: string; folder: string; repo?: string; branch?: string; devSite?: string;
  faults?: boolean; pictures?: boolean; routines?: Routine[]; priority?: 0 | 1 | 2 | 3; share?: number; areas?: string[];
  manager: string; board: string; place: { front: string; channel: string };
}

/** The project's setup from the card: what the owner gave, with every engineering rule in place. */
export function setupOf(i: SetupInput): Partial<ProjectSetup> & Pick<ProjectSetup, "name" | "manager" | "board" | "folders" | "places"> {
  return {
    name: i.name ?? i.id.charAt(0).toUpperCase() + i.id.slice(1), manager: i.manager, board: i.board, folders: { code: i.folder }, places: [i.place],
    ...(i.goal ? { goal: i.goal } : {}), ...(i.repo ? { repo: i.repo } : {}), branch: i.branch ?? "main", ...(i.devSite ? { devSite: i.devSite } : {}),
    rules: { ...ENGINEERING_RULES }, proof: { faults: i.faults ?? true, pictures: i.pictures ?? false },
    routines: i.routines ?? DEFAULT_ROUTINES.map((r) => ({ ...r })), priority: i.priority ?? 2, ...(i.share !== undefined ? { share: i.share } : {}), ...(i.areas?.length ? { areas: i.areas } : {}),
  };
}
