import { mkdir } from "node:fs/promises";
import {
  type Browser,
  type BrowserContext,
  devices,
  expect,
  type Page,
  test,
} from "@playwright/test";
import {
  expectNoDynamicEvaluationInLoadedScripts,
  watchCspAndSyntaxErrors,
} from "./helpers/browser-error-guard";

const artifactRoot = process.env.MARKSDRIVE_ARTIFACTS ?? "test-results/login-responsive";
const flowId = "11111111-1111-4111-8111-111111111111";
const viewportCases = [
  { width: 320, height: 480 },
  { width: 320, height: 568 },
  { width: 360, height: 640 },
  { width: 390, height: 844 },
  { width: 430, height: 932 },
  { width: 768, height: 1024 },
];
const screenshotSizes = new Set([
  "320x480",
  "320x568",
  "360x640",
  "390x844",
  "430x932",
  "768x1024",
]);

test.beforeAll(async () => {
  await mkdir(artifactRoot, { recursive: true });
});

async function expectNoHorizontalOverflow(page: Page, width: number) {
  const metrics = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    root: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  expect(metrics.viewport).toBe(width);
  expect(metrics.root).toBeLessThanOrEqual(width + 1);
  expect(metrics.body).toBeLessThanOrEqual(width + 1);
}

async function expectCardChildrenFit(page: Page) {
  const card = page.getByTestId("login-card");
  const violations = await card.evaluate((root) => {
    const bounds = root.getBoundingClientRect();
    const elements = Array.from(root.querySelectorAll<HTMLElement>("*"));
    return elements.flatMap((element) => {
      if (
        element.getClientRects().length === 0 ||
        getComputedStyle(element).visibility === "hidden"
      ) {
        return [];
      }
      const rect = element.getBoundingClientRect();
      const outside = rect.left < bounds.left - 1 || rect.right > bounds.right + 1;
      const overflow = element.clientWidth > 0 && element.scrollWidth > element.clientWidth + 1;
      if (!outside && !overflow) return [];
      return [
        {
          element: `${element.tagName.toLowerCase()}[${element.getAttribute("data-slot") ?? element.getAttribute("role") ?? ""}]`,
          left: Math.round(rect.left),
          right: Math.round(rect.right),
          cardLeft: Math.round(bounds.left),
          cardRight: Math.round(bounds.right),
          clientWidth: element.clientWidth,
          scrollWidth: element.scrollWidth,
        },
      ];
    });
  });
  expect(violations, JSON.stringify(violations)).toEqual([]);
}

async function mockLogin(page: Page, options: { qrError?: boolean } = {}) {
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/v1/me" || path === "/api/v1/me/preferences") {
      return route.fulfill({
        status: 401,
        json: { error: { code: "unauthorized", message: "Sign in" } },
      });
    }
    if (path === "/api/v1/auth/telegram/start") {
      return route.fulfill({
        json: { flowId, expiresAt: "2026-12-08T05:30:00Z", passwordRequired: false },
      });
    }
    if (path === "/api/v1/auth/telegram/qr/start") {
      if (options.qrError) {
        return route.fulfill({
          status: 503,
          json: { error: { code: "unavailable", message: "Fixture error" } },
        });
      }
      return route.fulfill({
        json: {
          flowId,
          state: "pending",
          expiresAt: "2026-12-08T05:30:00Z",
          qrUrl: "tg://login?token=fixture",
          qrExpiresAt: "2026-12-08T05:25:00Z",
        },
      });
    }
    if (path === "/api/v1/auth/cookie/telegram/qr/poll") {
      return route.fulfill({
        json: {
          flowId,
          state: "pending",
          qrUrl: "tg://login?token=fixture",
          qrExpiresAt: "2026-12-08T05:25:00Z",
          expiresAt: "2026-12-08T05:30:00Z",
        },
      });
    }
    if (
      path === "/api/v1/auth/cookie/telegram/verify-code" ||
      path === "/api/v1/auth/cookie/telegram/verify-password"
    ) {
      return route.fulfill({
        status: 400,
        json: { error: { code: "invalid_credentials", message: "Fixture rejected" } },
      });
    }
    return route.fulfill({
      status: 404,
      json: { error: { code: "not_found", message: "Not found" } },
    });
  });
}

async function openMobilePage(
  browser: Browser,
  width: number,
  height: number,
  theme: "light" | "dark",
) {
  const context: BrowserContext = await browser.newContext({
    ...devices["Pixel 7"],
    viewport: { width, height },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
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
  const assertBrowserClean = await watchCspAndSyntaxErrors(page);
  await mockLogin(page);
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Entrar com o Telegram" })).toBeVisible();
  const device = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    dpr: window.devicePixelRatio,
    touchPoints: navigator.maxTouchPoints,
    userAgent: navigator.userAgent,
    viewport: document.querySelector<HTMLMetaElement>('meta[name="viewport"]')?.content ?? "",
  }));
  expect(device.width).toBe(width);
  expect(device.dpr).toBe(3);
  expect(device.touchPoints).toBeGreaterThan(0);
  expect(device.userAgent).toContain("Android");
  expect(device.viewport).toContain("viewport-fit=cover");
  const brandMark = page.getByRole("img", { name: "MarksDrive" });
  await expect(brandMark).toBeVisible();
  await expect
    .poll(() => brandMark.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);
  await expect(brandMark).toHaveAttribute(
    "src",
    `/images/marks-drive/icon-${theme === "dark" ? "escuro" : "claro"}-128.png`,
  );
  const cardTitle = page.getByRole("heading", { name: "Entrar com o Telegram" });
  await expect(cardTitle).toHaveCSS("text-align", "center");
  if (width === 360 || width === 430) {
    const logo = await brandMark.boundingBox();
    expect(logo?.width ?? 0).toBeGreaterThanOrEqual(88);
  }
  if (width === 430) {
    await page.setViewportSize({ width: 414, height });
    const logo414 = await brandMark.boundingBox();
    expect(logo414?.width ?? 0).toBeGreaterThanOrEqual(88);
    await expectNoHorizontalOverflow(page, 414);
    await page.setViewportSize({ width, height });
  }
  const footer = page.getByTestId("login-footer");
  await expect(footer).toContainText(/MarksDrive v.+ · © \d{4} Marks/);
  await expectNoHorizontalOverflow(page, width);
  await expectCardChildrenFit(page);
  await expect(
    page.getByText("Chaves de API são reservadas para rclone e clientes externos.", {
      exact: true,
    }),
  ).toHaveCount(0);
  return { context, page, assertBrowserClean };
}

for (const size of viewportCases) {
  for (const theme of ["light", "dark"] as const) {
    test(`phone login fits every card child at ${size.width}x${size.height} (${theme}, mobile DPR 3)`, async ({
      browser,
    }) => {
      const { context, page, assertBrowserClean } = await openMobilePage(
        browser,
        size.width,
        size.height,
        theme,
      );
      try {
        const card = await page.getByTestId("login-card").boundingBox();
        const phone = await page.getByPlaceholder("+12025550123").boundingBox();
        expect(card).not.toBeNull();
        expect(phone).not.toBeNull();
        expect(phone!.x).toBeGreaterThanOrEqual(card!.x);
        expect(phone!.x + phone!.width).toBeLessThanOrEqual(card!.x + card!.width + 1);
        await expect(page.getByRole("tab", { name: "Telefone" })).toBeVisible();
        await expect(page.getByRole("tab", { name: "Código QR" })).toBeVisible();
        if (screenshotSizes.has(`${size.width}x${size.height}`)) {
          await page.screenshot({
            path: `${artifactRoot}/phone-${size.width}x${size.height}-${theme}.png`,
            fullPage: false,
          });
        }
        if (size.width === 320 && size.height === 480) {
          await page
            .locator(".login-form-panel")
            .evaluate((element) =>
              element.scrollTo({ top: element.scrollHeight, behavior: "instant" }),
            );
          await expect(page.getByTestId("login-footer")).toBeInViewport();
          await page.screenshot({
            path: `${artifactRoot}/phone-320x480-footer-${theme}.png`,
            fullPage: false,
          });
        }
        await assertBrowserClean();
      } finally {
        await context.close();
      }
    });

    if (size.width <= 430) {
      test(`QR login fits every card child at ${size.width}x${size.height} (${theme}, mobile DPR 3)`, async ({
        browser,
      }) => {
        const { context, page, assertBrowserClean } = await openMobilePage(
          browser,
          size.width,
          size.height,
          theme,
        );
        try {
          await page.getByRole("tab", { name: "Código QR" }).click();
          const qr = page.getByLabel("Código QR de login do Telegram");
          await expect(qr).toBeVisible();
          await expectCardChildrenFit(page);
          if (screenshotSizes.has(`${size.width}x${size.height}`)) {
            await page.screenshot({
              path: `${artifactRoot}/qr-${size.width}x${size.height}-${theme}.png`,
              fullPage: false,
            });
          }
          if (size.width === 320 && size.height === 480) {
            const panel = page.locator(".login-form-panel");
            const before = await panel.evaluate((element) => ({
              clientHeight: element.clientHeight,
              scrollHeight: element.scrollHeight,
            }));
            expect(before.scrollHeight).toBeGreaterThan(before.clientHeight);
            await panel.evaluate((element) =>
              element.scrollTo({ top: element.scrollHeight, behavior: "instant" }),
            );
            await expect(
              page.getByText("Configurações → Dispositivos → Vincular dispositivo desktop"),
            ).toBeInViewport();
            await expect(page.getByTestId("login-footer")).toBeInViewport();
            const after = await panel.evaluate((element) => element.scrollTop);
            expect(after).toBeGreaterThan(0);
            await page.screenshot({
              path: `${artifactRoot}/qr-320x480-bottom-${theme}.png`,
              fullPage: false,
            });
          }
          await assertBrowserClean();
        } finally {
          await context.close();
        }
      });
    }
  }
}

for (const theme of ["light", "dark"] as const) {
  test(`desktop login keeps the hero brand without duplicating the card logo (${theme})`, async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const assertBrowserClean = await watchCspAndSyntaxErrors(page);
    await page.emulateMedia({ colorScheme: theme });
    await page.addInitScript(
      ({ theme }) => {
        localStorage.setItem("theme", theme);
        localStorage.setItem("teldrive-locale", "pt-BR");
      },
      { theme },
    );
    await mockLogin(page);
    try {
      await page.goto("/login");
      await expect(page.getByRole("heading", { name: "Entrar com o Telegram" })).toBeVisible();
      await expectNoDynamicEvaluationInLoadedScripts(page);
      await expect(page.getByRole("img", { name: "Marks Drive" })).toBeVisible();
      await expect(
        page.getByTestId("login-card").getByRole("img", { name: "MarksDrive" }),
      ).toHaveCount(0);
      await expect(page.getByTestId("login-footer")).toContainText(
        /MarksDrive v.+ · © \d{4} Marks/,
      );
      await expectNoHorizontalOverflow(page, 1440);
      await page.screenshot({
        path: `${artifactRoot}/desktop-1440x900-${theme}.png`,
        fullPage: false,
      });
      await assertBrowserClean();
    } finally {
      await context.close();
    }
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`2FA code fits the mobile card at 360x420 (${theme}, DPR 3)`, async ({ browser }) => {
    const { context, page, assertBrowserClean } = await openMobilePage(browser, 360, 420, theme);
    try {
      await page.getByLabel("Número de telefone do Telegram").fill("+12025550123");
      await page.getByRole("button", { name: "Enviar código" }).click();
      await expect(page.getByLabel("Código do Telegram")).toBeVisible();
      await expectNoDynamicEvaluationInLoadedScripts(page);
      await expectCardChildrenFit(page);
      await page.screenshot({ path: `${artifactRoot}/code-360x420-${theme}.png`, fullPage: false });
      await assertBrowserClean();
    } finally {
      await context.close();
    }
  });

  test(`2FA password and error fit the mobile card at 360x420 (${theme}, DPR 3)`, async ({
    browser,
  }) => {
    const { context, page, assertBrowserClean } = await openMobilePage(browser, 360, 420, theme);
    try {
      await page.getByLabel("Número de telefone do Telegram").fill("+12025550123");
      await page.route("**/api/v1/auth/telegram/start", (route) =>
        route.fulfill({
          json: { flowId, expiresAt: "2026-12-08T05:30:00Z", passwordRequired: true },
        }),
      );
      await page.getByRole("button", { name: "Enviar código" }).click();
      const password = page.getByLabel("Senha de verificação em duas etapas");
      await expect(password).toBeVisible();
      await expectCardChildrenFit(page);
      await password.fill("fixture-password");
      await page.getByRole("button", { name: "Verificar e entrar" }).click();
      const toast = page.locator("[data-sonner-toast]").first();
      await expect(toast).toBeVisible({ timeout: 5000 });
      const box = await toast.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height).toBeLessThanOrEqual(420);
      await expectCardChildrenFit(page);
      await page.screenshot({
        path: `${artifactRoot}/password-error-360x420-${theme}.png`,
        fullPage: false,
      });
      await assertBrowserClean();
    } finally {
      await context.close();
    }
  });
}
