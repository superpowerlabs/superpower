/**
 * The values every new install starts with. The install file overrides each; config/install.ts fills them in.
 * They live in config, the one place allowed to name an install's values (proof/guards/hard-wired.mjs).
 */
import { homedir } from "node:os";
import { join } from "node:path";

/** The values every new install starts with. */
export const DEFAULTS = {
  timeZone: "America/Los_Angeles",
  port: 8790,
  /** Where Slack's web calls go. */
  slackApi: "https://slack.com/api/",
  /** (#600) The team's names in Slack until the owner picks others: the manager, then one per worker, in order. */
  team: { manager: "Max", names: ["Ada", "Ben", "Cleo", "Dev", "Eve", "Finn", "Gia", "Hugo", "Iris", "Jude", "Kai", "Lena"] },
  /** The one published Slack app's relay (relay/, docs/relay.md): where `superpower slack add` pairs this computer. */
  slackRelay: "https://superpower-relay.magic.af",
  switchAtPercent: 95,
  caps: { agentsAtOnce: 4, deliveriesPerDay: 60, memoryHoldGb: 16, memoryStopGb: 24 },
  /** The second brain: a folder named second-brain in paths.work unless the install names one. A new
   *  person's vault is made with these folders (memory/fresh.ts), each with a README saying what goes in it, and an
   *  ask's notes are searched in them (install.ts) unless the install names its own (an existing vault keeps its layout). */
  vaultName: "second-brain",
  vaultFolders: {
    about: "Who you are, what you are building and what matters to you. The team reads this first.",
    projects: "One note per project: what it is for, where it stands, what is next.",
    topics: "What you know about a subject, kept up to date: one note per subject.",
    sources: "One note per thing you read, watched or heard, with what was worth keeping from it.",
    decisions: "One note per decision: the date, what was decided and why.",
    research: "The team's research reports, one note each, written once you accept the work.",
  },
  notesPerBrief: 8,
  /** When the root cause of the day's lessons runs, in the install's zone. */
  rootCauseAt: "09:00",
  /** The back's board; its folder and socket sit in paths.data unless the install names them. */
  boardName: "superpower",
  workers: { quietMinutes: 15, runHours: 4, restartsOnHang: 2 },
  /** Onboarding with no questions: the daily summary's time for a new person (local time), and where each engine's
   *  own installer is fetched from when the computer has none (run as published, never changed). GitHub's device
   *  sign-in needs Superpower's GitHub app id, given as SUPERPOWER_GITHUB_CLIENT_ID until it is fixed here. */
  onboarding: {
    dailySummaryAt: "08:00",
    claudeInstaller: "https://claude.ai/install.sh",
    codexPackage: "@openai/codex",
    githubApi: "https://api.github.com/",
    githubLogin: "https://github.com/login/",
    /** Where a picked repository is copied from ("owner/name" is added). */
    githubGit: "https://github.com/",
    /** How often the front looks for problems to put on a card. */
    problemsEveryMs: 5 * 60_000,
  },
  /** Folders under the home folder of whoever runs Superpower: its own, next to the install file (before, ~/.superpower-old). */
  paths: () => ({ work: join(homedir(), ".superpower", "work"), data: join(homedir(), ".superpower", "data"), secrets: join(homedir(), ".superpower", "secrets") }),
} as const;

