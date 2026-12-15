import { chromium } from "playwright";

const browser = await chromium.launch({ headless: false });
const page = await browser.newPage();

await page.goto(
  "https://www.flashscore.com/football/africa/africa-cup-of-nations/",
  { waitUntil: "domcontentloaded", timeout: 60000 }
);

await page.waitForTimeout(10000);

console.log("URL:", page.url());
console.log("TITLE:", await page.title());
console.log("BODY:");
console.log((await page.locator("body").innerText()).slice(0, 10000));

console.log("MATCH ELEMENTS:");
for (const selector of [
  "[class*='event__match']",
  "[class*='event__participant']",
  "[class*='sportName']",
  "a[href*='/match/']"
]) {
  console.log(selector, await page.locator(selector).count());
}

await page.screenshot({ path: "matches-test.png", fullPage: true });
await browser.close();
