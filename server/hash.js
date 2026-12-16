import { createHash } from "node:crypto";

// JW Library stores SHA-256 as hex without padding each byte to two digits.
export function unpaddedSha256(bytes) {
  const digest = createHash("sha256").update(bytes).digest();
  let hex = "";
  for (const byte of digest) hex += byte.toString(16);
  return hex;
}
