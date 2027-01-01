import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export function nextAlpha(tags, sha) {
  let highest = 88n;
  for (const {name, commit} of tags) {
    const match = /^v0\.1\.0-alpha\.(0|[1-9]\d*)$/.exec(name);
    if (!match) continue;
    if (commit.sha === sha) return null;
    const n = BigInt(match[1]);
    if (n > highest) highest = n;
  }
  return `v0.1.0-alpha.${highest + 1n}`;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_SHA: sha, GITHUB_REPOSITORY: repo, GITHUB_OUTPUT: output,
    GITHUB_STEP_SUMMARY: summary, GITHUB_REF: ref } = process.env;
  if (ref !== "refs/heads/main" || !/^[a-f0-9]{40}$/.test(sha))
    throw Error("Alpha releases require main");
  const api = (path, ...args) => JSON.parse(execFileSync("gh",
    ["api", `repos/${repo}/${path}`, ...args], {encoding: "utf8"}));
  const tags = api("tags?per_page=100", "--paginate", "--slurp").flat();
  const tag = nextAlpha(tags, sha);
  if (tag === null) {
    appendFileSync(summary, "This commit already has an alpha tag. Skipping publication.\n");
  } else {
    execFileSync("bash", ["scripts/ci/version.sh", tag]);
    if (process.env.CHECK_ALERTS === "true" &&
        api("code-scanning/alerts?ref=refs/heads/main&state=open&per_page=1").length)
      throw Error("Review open code scanning alerts before releasing");
    if (api("git/ref/heads/main").object.sha !== sha)
      throw Error("main advanced during validation. Run again on the current commit.");
    // Creating a ref fails on collision and never replaces an existing tag.
    api("git/refs", "-X", "POST", "-f", "ref=refs/tags/" + tag, "-f", "sha=" + sha);
    appendFileSync(output, "tag=" + tag + "\n");
    appendFileSync(summary, "Created " + tag + " for " + sha + "\n");
  }
}
