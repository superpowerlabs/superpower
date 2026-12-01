// The Superpower release this copy is: package.json's version, the number CHANGES.md and the update use.
import { readFileSync } from "node:fs";

export const release: string = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version;
