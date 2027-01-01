import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

export default defineConfig({
  ...base,
  workers: 3,
  grep: /Arcavin titles|preference migration|saved view chart builder|saved view grouped measures|saved view summaries|saved view gallery|saved view timeline|saved view calendar|saved view board|personal grid layout|formula troubleshooting|linked record picker|contextual defaults|field validation|grid history|grid range|grid find|grid stays navigable|drawer retains|forced colors preserve|accessible layout at|interface builder|automation schedule|automation editor|source preview|source catalog|mirror schema|sync settings|sync health|warehouse review|destination permissions/,
  projects: (["chromium", "webkit", "firefox"] as const).map((browserName) => {
    const executablePath =
      process.env["ARCAVIN_" + browserName.toUpperCase() + "_PATH"];
    return {
      name: browserName,
      // Limit concurrent WebKit processes on shared Linux runners.
      ...(process.env.CI && browserName === "webkit"
        ? { workers: 1, timeout: 60_000 }
        : {}),
      use: { browserName, launchOptions: { executablePath } },
    };
  }),
});
