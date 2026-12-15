import { TIMEOUT } from "../../../constants/index.js";
import { openPageAndNavigate } from "../../index.js";

export const getListOfSeasons = async (context, leagueUrl) => {
  const page = await openPageAndNavigate(
    context,
    `${leagueUrl}/archive`
  );

  await page.waitForTimeout(5000);

  const seasons = await page.locator(
    "a.archiveTable__column--link"
  ).evaluateAll(links =>
    links.map(link => ({
      name: link.innerText.trim(),
      url: link.href
    })).filter(item => item.name && item.url)
  );

  await page.close();

  return seasons;
};