import { chromium } from "playwright";

const browser = await chromium.launch();
const page = await browser.newPage();

await page.goto(
  "https://www.flashscore.com/football/africa/africa-cup-of-nations/",
  { waitUntil: "domcontentloaded", timeout: 60000 }
);

await page.waitForTimeout(8000);

const matches = await page.locator("[class*='event__match']").evaluateAll(
  els => els.slice(0, 3).map(el => el.outerHTML)
);

for (let i = 0; i < matches.length; i++) {
  console.log(`\n========== MATCH ${i + 1} ==========`);
  console.log(matches[i]);
}

await browser.close();
