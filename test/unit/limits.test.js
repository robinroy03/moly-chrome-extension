import { describe, expect, test } from "vitest";
import {
  advance,
  ceilMin,
  EMPTY,
  formatSpan,
  isSpent,
  leftMs,
  MAX_GAP_MS,
  MAX_WINDOW_MIN,
  MINUTE,
  parseSeed,
  parseSite,
  ruleProblem,
  siteFor,
  statuses,
  usedMs,
  waitMs,
  withRule,
} from "../../extension/src/limits.js";

/** @typedef {import("../../extension/src/limits.js").State} State */

const NOW = Date.UTC(2026, 11, 22, 12);
const RULE = { allowMin: 5, windowMin: 120 };
const RULES = { "reddit.com": RULE };

/** @param {number} min */
const ago = (min) => NOW - min * MINUTE;
/** @param {Partial<State>} state @returns {State} */
const given = (state) => ({ ...EMPTY, rules: RULES, ...state });

describe("parseSite", () => {
  test.each([
    ["reddit.com", "reddit.com"],
    ["  Reddit.com ", "reddit.com"],
    ["https://www.reddit.com/r/all?x=1", "reddit.com"],
    ["//x.com", "x.com"],
    ["www.chess.com", "chess.com"],
    ["old.reddit.com", "old.reddit.com"],
    ["reddit.com.", "reddit.com"],
    ["www.com", "www.com"],
    ["bücher.de", "xn--bcher-kva.de"],
  ])("%s is %s", (typed, site) => expect(parseSite(typed)).toBe(site));

  test.each([
    "",
    "reddit",
    "two words.com",
    "chrome://extensions",
    "file:///tmp/a.html",
    "about:blank",
    "https://",
    ".com",
  ])("%s isn't a site", (typed) => expect(parseSite(typed)).toBeNull());
});

describe("siteFor", () => {
  test("covers subdomains, not lookalikes", () => {
    const rules = { "x.com": RULE };
    expect(siteFor("https://x.com/home", rules)).toBe("x.com");
    expect(siteFor("https://mobile.x.com/", rules)).toBe("x.com");
    expect(siteFor("https://netflix.com/", rules)).toBeNull();
    expect(siteFor("https://x.com.evil.net/", rules)).toBeNull();
    expect(siteFor("https://evil.net/?u=https://x.com", rules)).toBeNull();
  });

  test("the closer of two limits applies", () => {
    const rules = { "reddit.com": RULE, "old.reddit.com": RULE };
    expect(siteFor("https://old.reddit.com/", rules)).toBe("old.reddit.com");
    expect(siteFor("https://www.reddit.com/", rules)).toBe("reddit.com");
  });

  test("no page, no site", () => {
    expect(siteFor(undefined, RULES)).toBeNull();
    expect(siteFor("chrome://newtab/", RULES)).toBeNull();
  });
});

describe("ruleProblem", () => {
  test.each([
    [5, 120],
    [1, 2],
    [600, MAX_WINDOW_MIN],
  ])("%i in %i is fine", (allowMin, windowMin) =>
    expect(ruleProblem({ allowMin, windowMin })).toBeNull(),
  );

  test.each([
    [0, 120],
    [-1, 120],
    [1.5, 120],
    [Number.NaN, 120],
    [5, Number.NaN],
    [5, 0],
    [5, 5],
    [10, 5],
    [5, MAX_WINDOW_MIN + 1],
  ])("%d in %d is not", (allowMin, windowMin) =>
    expect(ruleProblem({ allowMin, windowMin })).toEqual(expect.any(String)),
  );
});

describe("usedMs", () => {
  test("counts only what's inside the window", () => {
    expect(usedMs([], 60, NOW)).toBe(0);
    expect(usedMs([[ago(90), ago(80)]], 60, NOW)).toBe(0);
    expect(usedMs([[ago(65), ago(55)]], 60, NOW)).toBe(5 * MINUTE);
    expect(
      usedMs(
        [
          [ago(30), ago(28)],
          [ago(10), ago(9)],
        ],
        60,
        NOW,
      ),
    ).toBe(3 * MINUTE);
  });

  test("a clock set back doesn't count the future", () => {
    expect(usedMs([[ago(-5), ago(-10)]], 60, NOW)).toBe(0);
  });
});

describe("walls", () => {
  test("up at the last millisecond, not before", () => {
    expect(isSpent(5 * MINUTE - 1, RULE, false)).toBe(false);
    expect(isSpent(5 * MINUTE, RULE, false)).toBe(true);
  });

  test("once up, stays until a whole minute is back", () => {
    expect(isSpent(4 * MINUTE + 1, RULE, true)).toBe(true);
    expect(isSpent(4 * MINUTE, RULE, true)).toBe(false);
  });

  test("the wait ends exactly when the wall does", () => {
    /** @type {[number, number][]} */
    const use = [[ago(100), ago(95)]];
    const wait = waitMs(use, RULE, NOW);
    expect(wait).toBe(21 * MINUTE);
    const at = (/** @type {number} */ ms) =>
      isSpent(usedMs(use, RULE.windowMin, NOW + ms), RULE, true);
    expect(at(wait - 1)).toBe(true);
    expect(at(wait)).toBe(false);
  });

  test("a 1-minute limit waits for the whole minute", () => {
    const rule = { allowMin: 1, windowMin: 60 };
    expect(waitMs([[ago(1), NOW]], rule, NOW)).toBe(60 * MINUTE);
  });
});

describe("advance", () => {
  test("time goes to the site that was in front", () => {
    const state = given({ open: { site: "reddit.com", seen: NOW - 30_000 } });
    const next = advance(state, null, NOW);
    expect(next.usage).toEqual({ "reddit.com": [[NOW - 30_000, NOW]] });
    expect(next.open).toBeNull();
  });

  test("one sitting is one stretch, however often it's looked at", () => {
    let state = advance(given({}), "reddit.com", NOW);
    for (let i = 1; i <= 8; i++)
      state = advance(state, "reddit.com", NOW + i * 30_000);
    expect(state.usage["reddit.com"]).toEqual([[NOW, NOW + 4 * MINUTE]]);
    expect(leftMs(state, NOW + 4 * MINUTE)).toBe(MINUTE);
  });

  test("nothing in front counts nothing", () => {
    const next = advance(advance(given({}), null, NOW), null, NOW + MINUTE);
    expect(next.usage).toEqual({});
    expect(leftMs(next, NOW)).toBeNull();
  });

  test("sleep isn't use", () => {
    const seen = NOW - MAX_GAP_MS - 1;
    const next = advance(
      given({ open: { site: "reddit.com", seen } }),
      "reddit.com",
      NOW,
    );
    expect(next.usage).toEqual({});
    expect(next.open).toEqual({ site: "reddit.com", seen: NOW });
  });

  test("a clock set back counts nothing and starts again", () => {
    const next = advance(
      given({ open: { site: "reddit.com", seen: NOW + MINUTE } }),
      "reddit.com",
      NOW,
    );
    expect(next.usage).toEqual({});
    expect(next.open?.seen).toBe(NOW);
  });

  test("a spent site is walled, and time on its wall isn't use", () => {
    const usage = {
      "reddit.com": /** @type {[number, number][]} */ ([[ago(5), NOW]]),
    };
    const next = advance(given({ usage }), "reddit.com", NOW);
    expect(next.spent).toEqual({ "reddit.com": true });
    expect(next.open).toBeNull();
  });

  test("each site has its own minutes", () => {
    const next = advance(
      given({
        rules: { ...RULES, "x.com": RULE },
        usage: { "reddit.com": [[ago(5), NOW]] },
      }),
      "x.com",
      NOW,
    );
    expect(next.spent).toEqual({ "reddit.com": true });
    expect(next.open?.site).toBe("x.com");
  });

  test("use older than any window is forgotten", () => {
    const old = NOW - (MAX_WINDOW_MIN + 1) * MINUTE;
    const next = advance(
      given({ usage: { "reddit.com": [[old - MINUTE, old]] } }),
      null,
      NOW,
    );
    expect(next.usage).toEqual({});
  });
});

describe("withRule", () => {
  const spent = given({
    usage: { "reddit.com": [[ago(5), NOW]] },
    spent: { "reddit.com": true },
  });

  test("removing a limit takes the wall down", () => {
    const next = withRule(spent, "reddit.com", null);
    expect(next.rules).toEqual({});
    expect(next.spent).toEqual({});
  });

  test("adding it back doesn't hand the minutes back", () => {
    const again = withRule(
      withRule(spent, "reddit.com", null),
      "reddit.com",
      RULE,
    );
    expect(advance(again, null, NOW).spent).toEqual({ "reddit.com": true });
  });

  test("a bigger allowance opens the site", () => {
    const next = withRule(spent, "reddit.com", { allowMin: 6, windowMin: 120 });
    expect(advance(next, null, NOW).spent).toEqual({});
  });
});

test("statuses: by name, with the wait only for a walled site", () => {
  const state = advance(
    given({
      rules: { "x.com": RULE, "chess.com": RULE },
      usage: { "x.com": [[ago(5), NOW]], "chess.com": [[ago(2), ago(1)]] },
    }),
    null,
    NOW,
  );
  expect(statuses(state, NOW)).toEqual([
    {
      site: "chess.com",
      rule: RULE,
      usedMs: MINUTE,
      spent: false,
      waitMs: 0,
    },
    {
      site: "x.com",
      rule: RULE,
      usedMs: 5 * MINUTE,
      spent: true,
      waitMs: 116 * MINUTE,
    },
  ]);
});

test("parseSeed keeps the good and drops the rest", () => {
  expect(
    parseSeed({
      "https://www.reddit.com": RULE,
      nonsense: RULE,
      "x.com": { allowMin: 10, windowMin: 5 },
      "chess.com": null,
    }),
  ).toEqual({ "reddit.com": RULE });
  expect(parseSeed(null)).toEqual({});
  expect(parseSeed("reddit.com")).toEqual({});
});

test("words for time", () => {
  expect(formatSpan(1)).toBe("1 minute");
  expect(formatSpan(90)).toBe("1 hour 30 minutes");
  expect(formatSpan(120)).toBe("2 hours");
  expect(formatSpan(1440)).toBe("1 day");
  expect(formatSpan(0)).toBe("0 minutes");
  expect(ceilMin(1)).toBe(1);
  expect(ceilMin(2 * MINUTE)).toBe(2);
});
