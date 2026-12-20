/**
 * Secret scan over everything the repository actually contains (committed
 * blobs, not the working tree). Run: node tests/scan-secrets.mjs
 */

import { execSync } from "node:child_process";

/** Placeholders we deliberately use; not real credentials. */
const EXPECTED = [
  ["dummy key", /\bdummy-key[A-Za-z0-9_-]*/],
  ["loopback host", /\b127\.0\.0\.1\b/],
  ["wildcard host", /\b0\.0\.0\.0\b/],
];

const patterns = [
  ["openai-style key", /\bsk-[A-Za-z0-9_-]{16,}/],
  ["openship pat", /\bopsh_pat_[A-Za-z0-9_-]+/],
  ["github pat", /\bgh[pousr]_[A-Za-z0-9]{20,}/],
  ["github fine-grained pat", /\bgithub_pat_[A-Za-z0-9_]{20,}/],
  ["slack token", /\bxox[baprs]-[A-Za-z0-9-]{10,}/],
  ["google api key", /\bAIza[0-9A-Za-z_-]{35}\b/],
  ["aws access key", /\bAKIA[0-9A-Z]{16}\b/],
  ["private key block", /-----BEGIN (RSA |OPENSSH |EC |PGP )?PRIVATE KEY-----/],
  ["bearer literal", /Bearer\s+[A-Za-z0-9._-]{20,}/],
  ["jwt", /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./],
  ["basic auth url", /https?:\/\/[^\/\s:@]+:[^\/\s:@]+@[^\/\s]+/],
  ["cloudflare api token", /\b[A-Za-z0-9_-]{37,40}\b(?=.*cloudflare)/i],
];

const identity = [
  ["windows user path", /C:\\\\Users\\\\[A-Za-z0-9_.-]+/g],
  ["project path", /D:\\\\Project\\\\[A-Za-z0-9_\\\\.-]+/g],
  ["email address", /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g],
  ["github account id", /\b70048042\b/g],
];

// Every file in the default branch's tree, with its blob content.
const files = execSync("git ls-tree -r --name-only HEAD", { encoding: "utf8" })
  .split("\n")
  .filter(Boolean);

let findings = 0;

for (const file of files) {
  if (/\.(png|jpg|jpeg|gif|webp|ico)$/i.test(file)) continue;
  let text;
  try {
    text = execSync(`git show HEAD:${file}`, { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
  } catch {
    continue;
  }
  for (const [label, re] of patterns) {
    const m = text.match(re);
    if (m) {
      // A hit that is only one of our known placeholders is not a finding.
      if (EXPECTED.some(([, ex]) => ex.test(m[0]))) continue;
      findings++;
      console.log(`SECRET  ${file}\n        [${label}] ${m.slice(0, 3).join(", ").slice(0, 120)}`);
    }
  }
}

for (const [label, re] of identity) {
  const hits = new Set();
  for (const file of files) {
    if (/\.(png|jpg|jpeg|gif|webp|ico)$/i.test(file)) continue;
    let text;
    try {
      text = execSync(`git show HEAD:${file}`, { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
    } catch {
      continue;
    }
    for (const m of text.match(re) ?? []) hits.add(m);
  }
  if (hits.size) {
    console.log(`IDENTITY ${label}: ${[...hits].slice(0, 8).join(", ")}`);
  }
}

// Also scan the commit messages themselves.
const log = execSync("git log --format=%B%n%an%n%ae", { encoding: "utf8" });
for (const [label, re] of patterns) {
  const m = log.match(re);
  if (m) {
    if (EXPECTED.some(([, ex]) => ex.test(m[0]))) continue;
    findings++;
    console.log(`SECRET  <commit message> [${label}] ${m[0].slice(0, 80)}`);
  }
}

console.log(`\nscanned ${files.length} files — ${findings} secret-shaped hits`);
