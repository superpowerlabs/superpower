/**
 * Signing a short text with a private key only one program reads, and checking it with the public key anyone may read
 *. Ed25519, Node's own. A missing or broken key or signature checks as false, never throws.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** The key pair at these two files, made when the private one is missing (the private file readable by its owner only). */
export function ensureKeyPair(privateFile: string, publicFile: string): void {
  if (existsSync(privateFile) && existsSync(publicFile)) return;
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  mkdirSync(dirname(privateFile), { recursive: true, mode: 0o700 });
  mkdirSync(dirname(publicFile), { recursive: true });
  writeFileSync(privateFile, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  writeFileSync(publicFile, publicKey.export({ type: "spki", format: "pem" }), { mode: 0o644 });
}

/** `text` signed with the private key in `privateFile`. */
export function signText(text: string, privateFile: string): string {
  return sign(null, Buffer.from(text), createPrivateKey(readFileSync(privateFile))).toString("base64");
}

/** Whether `sig` is `text` signed with the private key that goes with the public key in `publicFile`. */
export function signedBy(text: string, sig: unknown, publicFile: string): boolean {
  try { return typeof sig === "string" && sig !== "" && verify(null, Buffer.from(text), createPublicKey(readFileSync(publicFile)), Buffer.from(sig, "base64")); } catch { return false; }
}
