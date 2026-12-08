import { expect, type Page } from "@playwright/test";

type GuardedWindow = Window & { __marksdriveCspViolations?: string[] };

export async function watchCspAndSyntaxErrors(page: Page) {
  const consoleErrors: string[] = [];
  const syntaxErrors: string[] = [];
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      /content security policy|securitypolicyviolation|unsafe-eval|refused to (?:evaluate|execute)|syntaxerror/i.test(
        message.text(),
      )
    ) {
      consoleErrors.push(message.text());
    }
  });
  page.on("pageerror", (error) => {
    if (error.name === "SyntaxError") syntaxErrors.push(error.message);
  });
  await page.addInitScript(() => {
    window.addEventListener("securitypolicyviolation", (event) => {
      const guarded = window as GuardedWindow;
      guarded.__marksdriveCspViolations ??= [];
      guarded.__marksdriveCspViolations.push(
        `${event.violatedDirective}: ${event.blockedURI || "inline"}`,
      );
    });
  });

  return async () => {
    const eventViolations = await page.evaluate(
      () => (window as GuardedWindow).__marksdriveCspViolations ?? [],
    );
    expect(
      [...consoleErrors, ...syntaxErrors, ...eventViolations],
      "browser reported a CSP violation or SyntaxError",
    ).toEqual([]);
  };
}

export async function expectNoDynamicEvaluationInLoadedScripts(page: Page) {
  const scriptUrls = await page.evaluate(() => {
    const urls = new Set<string>();
    for (const entry of performance.getEntriesByType("resource")) {
      const resource = entry as PerformanceResourceTiming;
      if (resource.initiatorType === "script" || /\.(?:m?js|tsx)(?:\?|$)/.test(resource.name)) {
        urls.add(resource.name);
      }
    }
    for (const element of document.querySelectorAll<HTMLScriptElement>("script[src]")) {
      urls.add(element.src);
    }
    for (const element of document.querySelectorAll<HTMLLinkElement>('link[rel="modulepreload"][href]')) {
      urls.add(element.href);
    }
    return [...urls].filter((url) => new URL(url, location.href).origin === location.origin);
  });

  expect(scriptUrls.length, "page should have loaded JavaScript modules").toBeGreaterThan(0);
  for (const url of scriptUrls) {
    const response = await page.request.get(url);
    expect(response.ok(), `could not read loaded script ${url}`).toBeTruthy();
    const source = await response.text();
    expect(source, `dynamic evaluation found in page script ${url}`).not.toMatch(
      /(?<![\w$.])(?:new\s+)?Function\s*\(|(?<![\w$.])eval\s*\(/,
    );
  }
}
