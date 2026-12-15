import { chromium } from "playwright";
import pLimit from "p-limit";
import chalk from "chalk";

import { OUTPUT_PATH } from "./constants/index.js";
import { parseArguments } from "./cli/arguments/index.js";
import { promptUserOptions } from "./cli/prompts/index.js";
import { start, stop } from "./cli/loader/index.js";
import { initializeProgressbar } from "./cli/progressbar/index.js";

import {
  getMatchLinks,
  getMatchData,
} from "./scraper/services/matches/index.js";

import { writeDataToFile } from "./files/handle/index.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const withRetry = async (fn, retries = 3) => {
  try {
    return await fn();
  } catch (error) {
    if (retries === 0) throw error;
    const delay = (4 - retries) * 1000;
    console.warn(`⚠️ Retry in ${delay / 1000}s: ${error.message}`);
    await sleep(delay);
    return withRetry(fn, retries - 1);
  }
};

(async () => {
  let browser;
  let context;

  try {
    const cliOptions = parseArguments();
    browser = await chromium.launch({ headless: cliOptions.headless });
    context = await browser.newContext();

    // اختيار البطولة ونوع الملف مرة واحدة فقط.
    const { fileName, season, fileType } = await promptUserOptions(
      context,
      cliOptions
    );

    const intervalMs = cliOptions.updateInterval * 60 * 1000;
    let cycle = 0;

    console.info(
      chalk.green(`🔄 Automatic refresh enabled: every ${cliOptions.updateInterval} minutes.`)
    );
    console.info(chalk.yellow("Press Ctrl+C to stop."));

    // دورة جديدة بعد انتهاء الدورة السابقة؛ لا توجد دورات متداخلة.
    while (true) {
      cycle += 1;
      const startedAt = Date.now();
      const matchData = {};

      console.info(chalk.cyan(`\n========== UPDATE #${cycle} ==========`));
      start();

      try {
        const [fixtures, results] = await Promise.all([
          getMatchLinks(context, season?.url, "fixtures"),
          getMatchLinks(context, season?.url, "results"),
        ]);

        // منع تكرار نفس المباراة إذا ظهرت في القائمتين.
        const uniqueMatches = new Map();
        [...fixtures, ...results].forEach((match) => {
          if (match?.id && match?.url) uniqueMatches.set(match.id, match);
        });
        const matchLinks = [...uniqueMatches.values()];

        stop();

        if (matchLinks.length === 0) {
          console.warn("⚠️ No matches found in this update.");
        } else {
          console.info(`Found ${matchLinks.length} unique matches.`);
          const progressbar = initializeProgressbar(matchLinks.length);
          const limit = pLimit(cliOptions.concurrency);
          let processedCount = 0;

          const tasks = matchLinks.map((matchLink) =>
            limit(async () => {
              try {
                const data = await withRetry(() =>
                  getMatchData(context, matchLink)
                );
                matchData[matchLink.id] = data;
              } catch (error) {
                console.error(
                  `❌ Failed match ${matchLink.id}: ${error.message}`
                );
              } finally {
                processedCount += 1;
                progressbar.increment();

                if (processedCount % cliOptions.saveInterval === 0) {
                  writeDataToFile(matchData, fileName, fileType);
                }
              }
            })
          );

          await Promise.all(tasks);
          progressbar.stop();
          writeDataToFile(matchData, fileName, fileType);
          console.info(
            chalk.green(
              `✅ Update #${cycle} saved: ${Object.keys(matchData).length}/${matchLinks.length} matches.`
            )
          );
        }
      } catch (error) {
        stop();
        console.error(`❌ Update #${cycle} failed: ${error.message}`);
      } finally {
        stop();
      }

      const elapsed = Date.now() - startedAt;
      const waitMs = Math.max(0, intervalMs - elapsed);
      const waitMinutes = Math.ceil(waitMs / 60000);
      console.info(
        chalk.yellow(
          `⏳ Next update in about ${waitMinutes} minute(s). The scraper waits for the current cycle to finish before starting another.`
        )
      );
      await sleep(waitMs);
    }
  } catch (error) {
    stop();
    console.error(`\n${error.message}\n`);
  } finally {
    await context?.close();
    await browser?.close();
  }
})();
