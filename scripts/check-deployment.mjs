// Explicit post-deploy smoke test. Never called by the static site build.
import { chromium, expect } from "@playwright/test";
import { readFileSync } from "node:fs";

const local = process.argv.includes("--local");
const origin = local ? "http://localhost:4173" : "https://babel-origin-site.vercel.app";
const data = JSON.parse(readFileSync("src/data/product-status.json", "utf8"));
const version = data.distributions.find(d => d.kind === "npm").version.slice(1);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({baseURL: origin, permissions:["clipboard-read","clipboard-write"]});
  await page.addInitScript(() => {
    window.policyErrors = [];
    document.addEventListener("securitypolicyviolation", event => window.policyErrors.push(event.violatedDirective));
  });
  async function visit(path) {
    const response = await page.goto(path);
    expect(response.status()).toBe(200);
    const headers = response.headers();
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(await page.evaluate(() => window.policyErrors)).toEqual([]);
  }
  await visit("/download");
  for (const dist of data.distributions.filter(d => d.assetUrl)) {
    await expect(page.locator('a[href="' + dist.assetUrl + '"]').first()).toBeVisible();
    await expect(page.locator("main")).toContainText(dist.checksum);
  }
  await visit("/status");
  await expect(page.locator("main")).toContainText(data.sourceRevision.slice(0,12));
  await visit("/docs/getting-started/quickstart");
  await page.locator("starlight-theme-select select:visible").first().selectOption("light");
  await expect(page.locator("html")).toHaveAttribute("data-theme","light");
  await page.locator("button[data-code]").first().click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain("npm install --global babel-harness@" + version);
  await page.locator("button[data-open-modal]").first().click();
  await page.locator(".pagefind-ui__search-input").fill("install");
  await expect(page.locator(".pagefind-ui__result").first()).toBeVisible({timeout:15000});
  expect(await page.evaluate(() => window.policyErrors)).toEqual([]);
  if (!local) {
    for (const [source, target] of [["/demo","/tour"], ["/index.html","/"]]) {
      await visit(source + "?check=release");
      await expect(page).toHaveURL(origin + target + "?check=release");
    }
  }
  console.log("Verified", origin, version, "headers, downloads, checksums, revision, theme, copy, search",
    local ? "(hosted redirects excluded)" : "and redirects");
} finally {
  await browser.close();
}
