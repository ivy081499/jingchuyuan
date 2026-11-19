#!/usr/bin/env node
// Compare every *.html in a baseline dist against the current dist.
// Usage: node scripts/compare-dist.mjs <baseline-dist> [dist]
// Normalizes: astro scoped-css ids, hashed asset names, HTML entity spelling,
// whitespace runs (and, in "loose" mode, whitespace next to tags).
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";

const [baselineDir, distDir = "dist"] = process.argv.slice(2);
if (!baselineDir) {
  console.error("Usage: node scripts/compare-dist.mjs <baseline-dist> [dist]");
  process.exit(2);
}

async function htmlFiles(dir, root = dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await htmlFiles(full, root)));
    else if (entry.name.endsWith(".html")) out.push(relative(root, full));
  }
  return out.sort();
}

const decode = (s) =>
  s
    .replace(/&#38;|&amp;/g, "&")
    .replace(/&#34;|&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&#60;|&lt;/g, "<")
    .replace(/&#62;|&gt;/g, ">");

const strict = (s) =>
  decode(s)
    .replace(/data-astro-cid-[a-z0-9]+/g, "data-astro-cid")
    .replace(/(\/_astro\/[\w-]+)\.[\w-]+\.(css|js)/g, "$1.$2")
    .replace(/\s+/g, " ")
    .trim();
const loose = (s) => strict(s).replace(/\s*(<[^>]+>)\s*/g, "$1");

function firstDiff(a, b) {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

const baseline = await htmlFiles(baselineDir);
const current = await htmlFiles(distDir);
let differences = 0;

for (const file of baseline) {
  if (!current.includes(file)) {
    console.log(`MISSING  ${file}`);
    differences++;
    continue;
  }
  const a = await readFile(join(baselineDir, file), "utf8");
  const b = await readFile(join(distDir, file), "utf8");
  if (strict(a) === strict(b)) {
    console.log(`SAME     ${file}`);
    continue;
  }
  const la = loose(a);
  const lb = loose(b);
  if (la === lb) {
    console.log(`SAME*    ${file} (only whitespace next to tags differs)`);
    continue;
  }
  differences++;
  let rest = [la, lb];
  console.log(`DIFF     ${file}`);
  for (let n = 0; n < 5 && rest[0] !== rest[1]; n++) {
    const at = firstDiff(rest[0], rest[1]);
    console.log(`  baseline: …${rest[0].slice(Math.max(0, at - 60), at + 140)}…`);
    console.log(`  current : …${rest[1].slice(Math.max(0, at - 60), at + 140)}…`);
    // skip past the differing region for the next report
    const tailA = rest[0].slice(at);
    const tailB = rest[1].slice(at);
    let k = 1;
    while (k < 400 && tailA.slice(k, k + 40) && !tailB.includes(tailA.slice(k, k + 40))) k++;
    const sync = tailB.indexOf(tailA.slice(k, k + 40));
    if (sync < 0) break;
    rest = [tailA.slice(k), tailB.slice(sync)];
  }
}
for (const file of current) {
  if (!baseline.includes(file)) console.log(`NEW      ${file}`);
}
console.log(differences ? `\n${differences} file(s) differ.` : "\nNo differences in baseline pages.");
process.exit(differences ? 1 : 0);
