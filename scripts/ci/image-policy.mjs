import { readFileSync, appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function evaluate(report) {
  if (report?.ArtifactType !== "container_image" ||
      !Array.isArray(report.Results) ||
      !report.Results.some((result) => result.Class === "os-pkgs" && result.Packages?.length)) {
    throw new Error("Expected a container scan with an operating system package inventory");
  }
  const counts = { critical: 0, fixable: 0, unfixed: 0 };
  for (const result of report.Results) {
    for (const finding of result.Vulnerabilities ?? []) {
      if (finding.Severity === "CRITICAL") counts.critical++;
      else if (finding.Severity === "HIGH") {
        if (finding.FixedVersion?.trim()) counts.fixable++;
        else counts.unfixed++;
      }
    }
  }
  return { ...counts, blocked: counts.critical + counts.fixable > 0 };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const summary = [
    "### Image vulnerability checks",
    "| Image | Critical | High with fix | High without fix | Decision |",
    "| --- | ---: | ---: | ---: | --- |",
  ];
  for (const name of ["server", "studio", "script-runner"]) {
    const path = resolve(process.argv[2] ?? "reports", name + ".json");
    const result = evaluate(JSON.parse(readFileSync(path, "utf8")));
    if (result.blocked) process.exitCode = 1;
    summary.push(`| ${name} | ${result.critical} | ${result.fixable} | ${result.unfixed} | ${result.blocked ? "Block" : "Pass"} |`);
  }
  const text = summary.join("\n") + "\n";
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
}
