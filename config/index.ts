// config: the one install file, its reader and the importer of the earlier task runner's and chat front's settings (README.md).
// Every other part asks config for an install's values; none reads a settings file or the environment itself.
import { DEFAULTS } from "./defaults.ts";
import { settingOr } from "./install.ts";

export const part = "config";

export { DEFAULTS } from "./defaults.ts";
export { backupsFolder, checkInstall, keysFileFor, secretsFile, install, installFile, installSource, InstallError, readInstall, resetInstall, settingOr, summary, type Loaded } from "./install.ts";
export { importToday, todayFiles, type TodayFiles } from "./import.ts";
export { addTeamName, teamNow, teamOf } from "./team.ts";
export { standingRulesNow, writeProject, writeRelayDevice, writeSlackRelay, writeStandingRules, writeTimeZone, writeOwnerIds } from "./write.ts";
export { changeOnboarding, enginesFolder, movedProjects, onboardingFile, readOnboarding, relayAddress, githubClientId, superpowerFolder, type Asked, type OnboardingState } from "./onboarding.ts";
export { apiOf, neededServices, serviceOf, statsFile, statsFolder, type ServiceStatsSpec, services, servicesTable, type Service, type ServiceKey, type ServiceTest } from "./services.ts";
export { doorInstall, engineHomeOf, installFromAnswers, type DoorAnswers } from "./door.ts";
export { limitsFor, safetyPlaces, signedDecision, type SafetyPlaces } from "./safety.ts";

/**
 * The install's time zone: every time a person reads is in it (common/time.ts takes it as a parameter). Read once,
 * from the install file or today's settings; the default zone when neither can be read.
 */
export const timeZone: string = settingOr((i) => i.timeZone, DEFAULTS.timeZone);
export { dataHomeStep, moveBack, moveDataHome, oldDefaults } from "./datahome.ts";
export { CONFIG_STEPS, configShape, runConfigSteps, type ConfigStep } from "./migrate.ts";
