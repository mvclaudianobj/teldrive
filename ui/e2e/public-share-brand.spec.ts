import { mkdir } from "node:fs/promises";
import { devices, expect, test } from "@playwright/test";
import {
  expectNoDynamicEvaluationInLoadedScripts,
  watchCspAndSyntaxErrors,
} from "./helpers/browser-error-guard";

const artifactRoot = process.env.MARKSDRIVE_ARTIFACTS ?? "test-results/public-share-brand";
const token = "brand-check-token";
const validPath = `/api/v1/public/shares/${token}`;
const file = {
  id: "a2000000-0000-4000-8000-000000000001",
  name: "Brand check.pdf",
  kind: "file",
  mimeType: "application/pdf",
  size: 2048,
  encryption: false,
  status: "active",
  modTime: "2026-12-08T12:00:00Z",
  generation: 1,
  createdAt: "2026-12-08T12:00:00Z",
  updatedAt: "2026-12-08T12:00:00Z",
};

test.beforeAll(async () => {
  await mkdir(artifactRoot, { recursive: true });
});

async function installShareFixture(page: import("@playwright/test").Page) {
  const assertBrowserClean = await watchCspAndSyntaxErrors(page);
  await page.route("**/api/v1/public/shares/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === validPath) {
      return route.fulfill({
        json: {
          id: "b3333333-3333-4333-8333-333333333333",
          file,
          passwordProtected: false,
          permission: "read",
          embeddedTracks: false,
        },
      });
    }
    if (path === "/api/v1/public/shares/expired-brand-check") {
      return route.fulfill({
        status: 410,
        json: { error: { code: "expired", message: "The share has expired." } },
      });
    }
    if (path === "/api/v1/public/shares/password-brand-check") {
      return route.fulfill({
        status: 401,
        json: { error: { code: "password_required", message: "Enter the share password." } },
      });
    }
    return route.fulfill({
      status: 404,
      json: { error: { code: "not_found", message: "Missing" } },
    });
  });
  return assertBrowserClean;
}

for (const size of [
  { name: "mobile-360x800", width: 360, height: 800, mobile: true },
  { name: "desktop-1440x900", width: 1440, height: 900, mobile: false },
]) {
  for (const theme of ["light", "dark"] as const) {
    test(`public share uses the themed MarksDrive logo (${size.name}, ${theme})`, async ({
      browser,
    }) => {
      const context = await browser.newContext({
        ...(size.mobile ? devices["Pixel 7"] : {}),
        viewport: { width: size.width, height: size.height },
        isMobile: size.mobile,
        hasTouch: size.mobile,
        deviceScaleFactor: size.mobile ? 3 : 1,
      });
      const page = await context.newPage();
      await page.emulateMedia({ colorScheme: theme });
      await page.addInitScript(
        ({ theme }) => {
          localStorage.setItem("theme", theme);
          localStorage.setItem("teldrive-locale", "pt-BR");
        },
        { theme },
      );
      const assertBrowserClean = await installShareFixture(page);
      try {
        await page.goto(`/share/${token}`);
        const logo = page.locator('header img[alt="MarksDrive"]');
        await expect(logo).toBeVisible();
        await expect
          .poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth))
          .toBeGreaterThan(0);
        await expectNoDynamicEvaluationInLoadedScripts(page);
        await expect(logo).toHaveAttribute(
          "src",
          `/images/marks-drive/icon-${theme === "dark" ? "escuro" : "claro"}-128.png`,
        );
        await expect(page.locator("header svg")).toHaveCount(0);
        await expect(page).toHaveTitle("Brand check.pdf · MarksDrive");
        const metadata = await page.locator('meta[property="og:image"]').getAttribute("content");
        expect(new URL(metadata!, page.url()).pathname).toBe(
          "/images/marks-drive/banner-escuro-1200.webp",
        );
        const previewImage = await page.request.get(new URL(metadata!, page.url()).href);
        expect(previewImage.ok()).toBeTruthy();
        await page.screenshot({
          path: `${artifactRoot}/share-${size.name}-${theme}.png`,
          fullPage: false,
        });
        await assertBrowserClean();
      } finally {
        await context.close();
      }
    });

    for (const state of [
      { name: "invalid", token: "invalid-brand-check", expected: "error" },
      { name: "expired", token: "expired-brand-check", expected: "error" },
      { name: "password-protected", token: "password-brand-check", expected: "password" },
    ] as const) {
      test(`${state.name} public share keeps branded header (${size.name}, ${theme})`, async ({
        browser,
      }) => {
        const context = await browser.newContext({
          ...(size.mobile ? devices["Pixel 7"] : {}),
          viewport: { width: size.width, height: size.height },
          isMobile: size.mobile,
          hasTouch: size.mobile,
          deviceScaleFactor: size.mobile ? 3 : 1,
        });
        const page = await context.newPage();
        await page.emulateMedia({ colorScheme: theme });
        await page.addInitScript(
          ({ theme }) => {
            localStorage.setItem("theme", theme);
            localStorage.setItem("teldrive-locale", "pt-BR");
          },
          { theme },
        );
        const assertBrowserClean = await installShareFixture(page);
        try {
          await page.goto(`/share/${state.token}`);
          const logo = page.locator('header img[alt="MarksDrive"]');
          await expect(logo).toBeVisible();
          await expect
            .poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth))
            .toBeGreaterThan(0);
          await expect(logo).toHaveAttribute(
            "src",
            `/images/marks-drive/icon-${theme === "dark" ? "escuro" : "claro"}-128.png`,
          );
          await expect(page.locator("header svg")).toHaveCount(0);
          await expect(page).toHaveTitle("MarksDrive — Marks Infrastructure");
          if (state.expected === "password") {
            await expect(page.locator('main input[type="password"]')).toBeVisible();
          } else {
            await expect(page.locator("main h1")).toBeVisible();
          }
          await assertBrowserClean();
        } finally {
          await context.close();
        }
      });
    }
  }
}
