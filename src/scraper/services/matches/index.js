
import { openPageAndNavigate, waitForSelectorSafe } from "../../index.js";

export const getMatchLinks = async (context, leagueSeasonUrl, type) => {
  const page = await openPageAndNavigate(context, `${leagueSeasonUrl}/${type}`);

  try {
    const MATCH_SELECTOR = ".event__match";
    const LOAD_MORE_SELECTOR = '[data-testid="wcl-buttonLink"]';

    await page.waitForTimeout(5000);

    let emptyCycles = 0;

    while (emptyCycles < 4) {
      const before = await page.locator(MATCH_SELECTOR).count();
      const button = page.locator(LOAD_MORE_SELECTOR).first();

      if (!(await button.count())) break;

      try {
        await button.click({ timeout: 3000 });
        await page.waitForTimeout(1000);
      } catch {
        break;
      }

      const after = await page.locator(MATCH_SELECTOR).count();

      emptyCycles = after <= before ? emptyCycles + 1 : 0;
    }

    const matchIdList = await page.locator(MATCH_SELECTOR).evaluateAll(elements =>
      elements.map(element => ({
        id: element.id.replace(/^g_1_/, ""),
        url: element.querySelector("a.eventRowLink")?.href ?? null,
        home: element.querySelector(
          ".event__homeParticipant [data-testid='wcl-scores-simpleText1'], .event__homeParticipant [data-testid='wcl-simple-text-01'], .event__homeParticipant"
        )?.innerText.trim(),
        away: element.querySelector(
          ".event__awayParticipant [data-testid='wcl-scores-simpleText1'], .event__awayParticipant [data-testid='wcl-simple-text-01'], .event__awayParticipant"
        )?.innerText.trim()
      })).filter(match => match.id && match.url && match.home && match.away)
    );

    console.info(`Found ${matchIdList.length} matches for ${type}`);

    return matchIdList;

  } finally {
    await page.close();
  }
};

export const getMatchData = async (context, { id: matchId, url }) => {
  const page = await openPageAndNavigate(context, url);

  try {
    await waitForSelectorSafe(page, [
      ".duelParticipant__startTime",
      "div[data-testid='wcl-summaryMatchInformation'] > div"
    ]);

    const matchData = await extractMatchData(page);
    const information = await extractMatchInformation(page);
    const goalEvents = await extractGoalscorers(page, matchData.home?.name, matchData.away?.name);
    const goalscorers = goalEvents.goals;
    const penaltyShootout = goalEvents.penaltyShootout;
    const lineupsLink = buildLineupsUrl(url);
    let lineups = { home: { formation: null, coach: null, players: [] }, away: { formation: null, coach: null, players: [] } };

    // التشكيلة اختيارية: إذا لم تكن منشورة أو تغيّر شكل الصفحة، لا نوقف استخراج باقي البيانات.
    try {
      await page.goto(lineupsLink, { waitUntil: "domcontentloaded", timeout: 60000 });
      await page.waitForFunction(() => {
        const body = document.body?.innerText || "";
        return body.includes("STARTING LINEUPS")
          || body.includes("FORMATION")
          || document.querySelector(".lf__player, [data-testid*='lineup-player'], [class*='lineupPlayer']");
      }, { timeout: 12000 }).catch(() => {});
      await page.waitForTimeout(1500);
      lineups = await extractLineups(page);
      const lineupDiagnostic = {
        url: page.url(),
        title: await page.title(),
        playerNodes: await page.locator(".lf__player, [data-testid*='lineup-player'], [class*='lineupPlayer']").count(),
        bodyPreview: (await page.locator("body").innerText().catch(() => "")).slice(0, 900)
      };
      console.info("LINEUPS URL:", lineupDiagnostic.url);
      console.info("LINEUPS TITLE:", lineupDiagnostic.title);
      console.info("LINEUPS PLAYER NODES:", lineupDiagnostic.playerNodes);
      console.info("LINEUPS BODY:", lineupDiagnostic.bodyPreview.replace(/\\n/g, " | "));
    } catch (error) {
      console.warn("Could not extract lineups:", error.message);
    }

    const statsLink = buildStatsUrl(url);

    console.log("Stats URL:", statsLink);

    let statistics = [];

    // الإحصائيات اختيارية: إذا تعذّر تحميل صفحة الإحصائيات، نحافظ على بيانات المباراة.
    try {
      await page.goto(statsLink, {
        waitUntil: "domcontentloaded",
        timeout: 30000
      });
      await page.waitForFunction(() => {
        const body = document.body?.innerText || "";
        return body.includes("Ball possession")
          || body.includes("Total shots")
          || document.querySelector("[data-testid*='statistics'], [class*='statisticsRow'], [class*='statRow']");
      }, { timeout: 12000 }).catch(() => {});
      await page.waitForTimeout(1000);
      statistics = await extractMatchStatistics(page);
      const statsDiagnostic = {
        url: page.url(),
        title: await page.title(),
        knownRows: await page.locator("div[data-testid='wcl-statistics']").count(),
        alternativeRows: await page.locator("[data-testid*='statistics'], [class*='statisticsRow'], [class*='statRow']").count(),
        bodyPreview: (await page.locator("body").innerText().catch(() => "")).slice(0, 1100)
      };
      console.info("STATS URL:", statsDiagnostic.url);
      console.info("STATS TITLE:", statsDiagnostic.title);
      console.info("STATS ROWS:", statsDiagnostic.knownRows, "/", statsDiagnostic.alternativeRows);
      console.info("STATS BODY:", statsDiagnostic.bodyPreview.replace(/\\n/g, " | "));
      if (statistics.length === 0) {
        console.warn(`No statistics available for match ${matchId} (may not be published yet).`);
      }
    } catch (error) {
      console.warn(`Could not load statistics for match ${matchId}: ${error.message}`);
    }

    return {
      matchId,
      ...matchData,
      information,
      statistics,
      goalscorers,
      penaltyShootout,
      lineups
    };

  } finally {
    await page.close();
  }
};

const buildLineupsUrl = (matchUrl) => {
  if (!matchUrl) return null;
  const url = new URL(matchUrl);
  const base = url.origin + url.pathname.replace(/\/$/, "");
  const mid = url.searchParams.get("mid") || url.pathname.split("/").filter(Boolean).pop();
  return `${base}/lineups/0/?mid=${mid}`;
};

const buildStatsUrl = (matchUrl) => {
  if (!matchUrl) return null;

  const url = new URL(matchUrl);
  const base = url.origin + url.pathname.replace(/\/$/, "");
  const mid = url.searchParams.get("mid") || url.pathname.split("/").filter(Boolean).pop();

  return `${base}/summary/stats/0/?mid=${mid}`;
};

const extractMatchData = async (page) => {
  await waitForSelectorSafe(page, [
    "span[data-testid='wcl-scores-overline-03']",
    ".duelParticipant__startTime",
    ".fixedHeaderDuel__detailStatus",
    ".tournamentHeader__country > a",
    ".detailScore__wrapper span:not(.detailScore__divider)",
    ".duelParticipant__home .participant__image",
    ".duelParticipant__away .participant__image",
    ".duelParticipant__home .participant__participantName.participant__overflow",
    ".duelParticipant__away .participant__participantName.participant__overflow"
  ]);

  return await page.evaluate(() => ({
    stage: Array.from(
      document.querySelectorAll("span[data-testid='wcl-scores-overline-03']")
    )[2]?.innerText.trim()?.split(" - ").pop()?.trim(),

    date: document.querySelector(".duelParticipant__startTime")?.innerText.trim(),

    status:
      document.querySelector(".fixedHeaderDuel__detailStatus")?.innerText.trim()
      || (document.querySelector(".duelParticipant__startTime") ? "NOT STARTED" : "UNKNOWN"),

    home: {
      name: document.querySelector(
        ".duelParticipant__home .participant__participantName.participant__overflow"
      )?.innerText.trim(),

      image: document.querySelector(
        ".duelParticipant__home .participant__image"
      )?.src
    },

    away: {
      name: document.querySelector(
        ".duelParticipant__away .participant__participantName.participant__overflow"
      )?.innerText.trim(),

      image: document.querySelector(
        ".duelParticipant__away .participant__image"
      )?.src
    },

    result: {
      home: Array.from(
        document.querySelectorAll(
          ".detailScore__wrapper span:not(.detailScore__divider)"
        )
      )[0]?.innerText.trim(),

      away: Array.from(
        document.querySelectorAll(
          ".detailScore__wrapper span:not(.detailScore__divider)"
        )
      )[1]?.innerText.trim(),

      regulationTime: document.querySelector(".detailScore__fullTime")
        ?.innerText.trim()?.replace(/[\n()]/g, ""),

      penalties: Array.from(
        document.querySelectorAll('[data-testid="wcl-scores-overline-02"]')
      )
        .find(element =>
          element.innerText.trim().toLowerCase() === "penalties"
        )
        ?.nextElementSibling?.innerText?.trim().replace(/\s+/g, "")
    }
  }));
};

const extractMatchInformation = async (page) => {
  return await page.evaluate(() => {
    const clean = value => (value ?? "").replace(/\s+/g, " ").replace(/(^[:\s]+|[:\s]+$|:)/g, "").trim();
    const output = [];
    const seen = new Set();
    const add = (category, value) => {
      category = clean(category);
      value = clean(value);
      if (!category || !value) return;
      const key = category.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      output.push({ category, value });
    };

    // Current and older Flashscore match-information containers.
    const roots = Array.from(document.querySelectorAll([
      "div[data-testid='wcl-summaryMatchInformation']",
      "[data-testid*='summaryMatchInformation']",
      "[class*='summaryMatchInformation']",
      "[class*='matchInformation']"
    ].join(",")));

    for (const root of roots) {
      const direct = Array.from(root.children);
      for (let i = 0; i < direct.length; i += 2) {
        const category = direct[i];
        const value = direct[i + 1];
        if (category && value) add(category.textContent, value.textContent);
      }

      // Some layouts wrap each label/value pair in its own row.
      for (const row of Array.from(root.querySelectorAll("[class*='row'], [data-testid*='row']"))) {
        const parts = Array.from(row.children).map(node => clean(node.textContent)).filter(Boolean);
        if (parts.length >= 2) add(parts[0], parts.slice(1).join(" "));
      }

      // Definition-list layout fallback.
      const terms = Array.from(root.querySelectorAll("dt"));
      for (const term of terms) {
        const value = term.nextElementSibling;
        if (value) add(term.textContent, value.textContent);
      }
    }

    return output;
  });
};

// استخراج التشكيلة والخطة والمدرب إذا كانت المعلومات ظاهرة في صفحة Flashscore.
const extractLineups = async (page) => {
  return await page.evaluate(() => {
    const clean = value => (value ?? "").replace(/\s+/g, " ").trim() || null;
    const sideSelectors = {
      home: [".lf__home", "[class*='homeLineup']", "[data-testid*='home-lineup']"],
      away: [".lf__away", "[class*='awayLineup']", "[data-testid*='away-lineup']"]
    };
    const first = (root, selectors) => {
      for (const selector of selectors) {
        const found = root.querySelector(selector);
        if (found) return found;
      }
      return null;
    };
    const all = (root, selectors) => {
      for (const selector of selectors) {
        const found = Array.from(root.querySelectorAll(selector));
        if (found.length) return found;
      }
      return [];
    };
    const result = {};
    for (const side of ["home", "away"]) {
      const sideRoot = first(document, sideSelectors[side]) || document;
      const formationNode = first(sideRoot, [".lf__formation", "[class*='formation']"]);
      const coachNode = first(sideRoot, [".lf__coach", "[class*='coach']"]);
      const playerNodes = all(sideRoot, [
        ".lf__player", "[data-testid*='lineup-player']", "[class*='lineupPlayer']"
      ]);
      const players = [];
      const seen = new Set();
      for (const node of playerNodes) {
        const nameNode = first(node, [".lf__playerName", "[class*='playerName']", "[data-testid*='player-name']"]);
        const name = clean(nameNode?.textContent);
        if (!name || name.length > 80 || seen.has(name)) continue;
        seen.add(name);
        const numberNode = first(node, [".lf__playerNumber", "[class*='playerNumber']", "[data-testid*='shirt-number']"]);
        const positionNode = first(node, [".lf__playerPosition", "[class*='playerPosition']", "[data-testid*='position']"]);
        const className = String(node.className ?? "").toLowerCase();
        const substitute = /substitute|bench/.test(className) || node.closest(".lf__substitutes, [class*='substitute']") !== null;
        players.push({
          name,
          number: clean(numberNode?.textContent),
          position: clean(positionNode?.textContent),
          role: substitute ? "substitute" : "starter"
        });
      }
      result[side] = {
        formation: clean(formationNode?.textContent),
        coach: clean(coachNode?.textContent),
        players
      };
    }

    const bodyLines = (document.body.innerText || "").split(/\n/).map(line => line.trim()).filter(Boolean);

    // Formation and coaches are independent of whether player DOM selectors worked.
    const formationIndex = bodyLines.indexOf("FORMATION");
    if (formationIndex > 0 && formationIndex < bodyLines.length - 1) {
      result.home.formation = result.home.formation || bodyLines[formationIndex - 1];
      result.away.formation = result.away.formation || bodyLines[formationIndex + 1];
    }

    const coachesIndex = bodyLines.indexOf("COACHES");
    if (coachesIndex >= 0) {
      result.home.coach = result.home.coach || bodyLines[coachesIndex + 1] || null;
      result.away.coach = result.away.coach || bodyLines[coachesIndex + 2] || null;
    }

    // Text fallback: Flashscore lists each starter as shirt number on one line,
    // followed by the player's name on the next line. The first 11 belong to
    // the home side and the next 11 to the away side.
    if (!result.home.players.length || !result.away.players.length) {
      const startIndex = bodyLines.indexOf("STARTING LINEUPS");
      const benchIndex = bodyLines.indexOf("SUBSTITUTES");
      if (startIndex >= 0 && benchIndex > startIndex) {
        const section = bodyLines.slice(startIndex + 1, benchIndex);
        const parsed = [];
        for (let i = 0; i < section.length - 1; i++) {
          if (/^\d{1,2}$/.test(section[i])) {
            const rawName = section[i + 1];
            if (rawName && rawName.length <= 70 && !/^\d{1,2}$/.test(rawName)) {
              const name = rawName.replace(/\s*\((?:G|C)\)/g, "").trim();
              if (name) parsed.push({
                name,
                number: section[i],
                position: /\(G\)/.test(rawName) ? "Goalkeeper" : null,
                role: "starter"
              });
              i++;
            }
          }
        }
        const starters = parsed.slice(0, 22);
        const homePlayers = starters.slice(0, 11);
        const awayPlayers = starters.slice(11, 22);
        if (homePlayers.length === 11 && !result.home.players.length) result.home.players = homePlayers;
        if (awayPlayers.length === 11 && !result.away.players.length) result.away.players = awayPlayers;
      }
    }
    return result;
  });
};

const extractMatchStatistics = async (page) => {
  return await page.evaluate(() => {
    const clean = value => (value ?? "").replace(/\s+/g, " ").trim();
    const output = [];
    const seen = new Set();
    const add = (category, homeValue, awayValue) => {
      category = clean(category);
      homeValue = clean(homeValue);
      awayValue = clean(awayValue);
      if (!category || !homeValue || !awayValue) return;
      const key = [category.toLowerCase(), homeValue, awayValue].join("|");
      if (seen.has(key)) return;
      seen.add(key);
      output.push({ category, homeValue, awayValue });
    };
    const rowSelectors = [
      "[data-testid='wcl-statistics']", "[data-testid*='statistics-row']",
      "[data-testid*='statistic-row']", "[class*='statisticsRow']",
      "[class*='statRow']", "[class*='wcl-statistics']"
    ];
    let rows = [];
    for (const selector of rowSelectors) {
      rows = Array.from(document.querySelectorAll(selector));
      if (rows.length) break;
    }
    for (const row of rows) {
      const categoryNode = row.querySelector(
        "[data-testid*='statistics-category'], [class*='statisticsCategory'], [class*='statCategory']"
      );
      const valueNodes = Array.from(row.querySelectorAll(
        "[data-testid*='statistics-value'], [class*='statisticsValue'], [class*='statValue']"
      ));
      const values = valueNodes.map(node => clean(node.textContent)).filter(Boolean);
      const parts = Array.from(row.children).map(child => clean(child.textContent)).filter(Boolean);
      const category = clean(categoryNode?.textContent) || (parts.length >= 3 ? parts[1] : "");
      if (values.length >= 2) add(category, values[0], values[values.length - 1]);
      else if (parts.length >= 3) add(category, parts[0], parts[parts.length - 1]);
    }

    // Flashscore text layout: home value, label, away value.
    const lines = (document.body.innerText || "").split(/\n/).map(clean).filter(Boolean);
    const labels = new Set([
      "Ball possession", "Total shots", "Shots on target", "Shots off target",
      "Off target", "On target", "Corner kicks", "Free kicks", "Offsides",
      "Throw-ins", "Fouls", "Yellow cards", "Red cards", "Goal kicks",
      "Saves", "Blocked shots", "Hit the woodwork", "Successful passes",
      "Long passes", "Crosses", "Tackles", "Interceptions", "Clearances",
      "Duels won", "Aerial duels", "Dribbles", "Big chances", "Shots inside box",
      "Shots outside box", "Expected goals (xG)"
    ]);
    const numeric = value => /^\d+(?:[.,]\d+)?%?$/.test(value);
    for (let i = 1; i < lines.length - 1; i++) {
      if (labels.has(lines[i]) && numeric(lines[i - 1]) && numeric(lines[i + 1])) {
        add(lines[i], lines[i - 1], lines[i + 1]);
      }
    }
    return output;
  });
};

// مسجلو الأهداف كما تعرضهم صفحة المباراة؛ لا نضيف اسماً إذا لم يظهر بوضوح.
const extractGoalscorers = async (page, homeTeamName, awayTeamName) => {
  return await page.evaluate(({ homeTeamName, awayTeamName }) => {
    const clean = value => (value ?? "").replace(/\s+/g, " ").trim() || null;

    let containers = Array.from(document.querySelectorAll(".smv__incident"));
    if (!containers.length) {
      containers = Array.from(document.querySelectorAll("[data-testid*='incident']"));
    }

    const goals = [];
    const penaltyShootout = [];
    const seen = new Set();

    for (const element of containers) {
      const buttons = Array.from(element.querySelectorAll(
        "button.wcl-tooltip-trigger.cct__triggerButton[aria-label], button[aria-label]"
      ));
      const eventButton = buttons.find(button => {
        const label = button.getAttribute("aria-label") ?? "";
        const icon = button.querySelector("[data-icon]")?.getAttribute("data-icon") ?? "";
        return /goal|scor|into the net|finds the net/i.test(label)
          || /incidents-goal/i.test(icon);
      });

      const nodes = [element, ...Array.from(element.querySelectorAll("*"))];
      const eventMeta = nodes.map(node => [
        String(node.className ?? ""),
        node.getAttribute?.("data-testid") ?? "",
        node.getAttribute?.("aria-label") ?? "",
        node.getAttribute?.("title") ?? "",
        node.getAttribute?.("data-icon") ?? ""
      ].join(" ")).join(" ").toLowerCase();
      const text = clean(element.innerText) ?? "";
      const label = eventButton?.getAttribute("aria-label") ?? "";

      const isGoal = /incidents-goal|goal|scoring|penalty.?scored|own.?goal|into the net/i.test(eventMeta + " " + label)
        || /own goal|penalty scored|goal/i.test(text);
      if (!isGoal) continue;

      // فواجهة Flashscore الجديدة، اسم الهداف قد يكون داخل aria-label فقط.
      // مثال: "Victor Osimhen passes to Akor Adams (Nigeria), who ... into the net."
      let player = null;
      let labelTeam = null;
      const passToGoal = label.match(/(?:passes to|crosses to|sets up)\s+([^,()]+?)\s+\(([^)]+)\),\s+who\b/i);
      if (passToGoal) {
        player = clean(passToGoal[1]);
        labelTeam = clean(passToGoal[2]);
      }

      if (!player) {
        const directGoal = label.match(/(?:goal!?\s*)?([^.!?,()]+?)\s+\(([^)]+)\)\s+(?:scores|scored|finds? the net|puts? the ball in the net)\b/i);
        if (directGoal) {
          player = clean(directGoal[1]);
          labelTeam = clean(directGoal[2]);
        }
      }

      if (!player) {
        const playerElement = element.querySelector(
          ".smv__playerName, [data-testid*='player'], [class*='playerName'], [class*='participantName']"
        );
        player = clean(playerElement?.textContent);
      }

      if (!player || player.length > 70) continue;

      const minute = clean(element.querySelector(
        ".smv__timeBox, [data-testid*='time'], [class*='timeBox'], [class*='minute']"
      )?.textContent);

      // Determine the team side before classifying or storing this event.
      const hasHomeScore = Boolean(element.querySelector(".smv__incidentHomeScore"));
      const hasAwayScore = Boolean(element.querySelector(".smv__incidentAwayScore"));
      let side = hasHomeScore !== hasAwayScore
        ? (hasHomeScore ? "home" : "away")
        : null;

      if (!side) {
        let ancestor = element;
        for (let level = 0; ancestor && level < 5; level++, ancestor = ancestor.parentElement) {
          const meta = [
            String(ancestor.className ?? ""),
            ancestor.getAttribute?.("data-testid") ?? ""
          ].join(" ").toLowerCase();
          const hasHome = /home|left/.test(meta);
          const hasAway = /away|right/.test(meta);
          if (hasHome !== hasAway) {
            side = hasHome ? "home" : "away";
            break;
          }
        }
      }

      const team = side === "home"
        ? homeTeamName
        : side === "away"
          ? awayTeamName
          : labelTeam;

      const eventDescription = eventMeta + " " + label + " " + text;
      const isOwnGoal = /own.?goal/i.test(eventDescription);
      const isPenalty = /penalt/i.test(eventDescription);
      const isExplicitShootout = /penalty.?shoot.?out|shoot.?out|penalties/i.test(eventDescription);
      // Regular-time minutes carry a minute mark (e.g. 75'). Shootout attempts
      // are usually numbered without that mark, and are stored separately.
      const isShootout = !isOwnGoal && isPenalty && (
        isExplicitShootout || Boolean(minute && !/['’′]/.test(minute))
      );
      if (isShootout) {
        const key = [player, minute, side, "penalty_shootout"].join("|");
        if (!seen.has(key)) {
          seen.add(key);
          penaltyShootout.push({ player, team, side, attempt: minute, type: "penalty_shootout" });
        }
        continue;
      }

      // Penalties scored during the match and own goals both count in the official score.
      const detail = isOwnGoal ? "own_goal" : isPenalty ? "penalty" : "goal";

      const key = [player, minute, side, detail].join("|");
      if (seen.has(key)) continue;
      seen.add(key);
      goals.push({ player, team, side, minute, type: detail });
    }

    return { goals, penaltyShootout };
  }, { homeTeamName, awayTeamName });
};