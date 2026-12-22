import { expect, MINUTE, RULE, test } from "./moly.js";

const RULES = { "reddit.com": RULE };

test("use is counted while the site is in front, and only then", async ({
  moly,
}) => {
  await moly.given(RULES);
  const reddit = await moly.context.newPage();
  await reddit.goto("http://www.reddit.com/");
  await expect
    .poll(async () => (await moly.state()).open?.site)
    .toBe("reddit.com");
  await reddit.waitForTimeout(1500);

  const other = await moly.context.newPage();
  await other.goto("http://example.com/");
  await expect.poll(async () => (await moly.state()).open).toBeNull();
  const used = (await moly.state()).usage["reddit.com"];
  expect(used).toHaveLength(1);
  const [start, end] = used[0];
  expect(end - start).toBeGreaterThan(1000);
  expect(end - start).toBeLessThan(15_000);

  await other.waitForTimeout(1500);
  await other.goto("http://example.org/");
  expect((await moly.state()).usage["reddit.com"]).toEqual(used);
});

test("the wall goes up when the minutes run out mid-visit", async ({
  moly,
}) => {
  await moly.given(RULES, { "reddit.com": { usedMs: 5 * MINUTE - 3000 } });
  const page = await moly.context.newPage();
  await page.goto("http://www.reddit.com/r/all");
  await expect(page.getByRole("heading")).toHaveText("A page");

  await expect(page.getByRole("heading")).toHaveText("reddit.com is blocked.", {
    timeout: 10_000,
  });
  await expect(page.getByRole("status")).toHaveText(
    /^Try again in 1 hour 5\d minutes\.$/,
  );
});

test("a spent site is walled on arrival, by any road", async ({ moly }) => {
  await moly.given(RULES, { "reddit.com": { usedMs: 5 * MINUTE } });
  const page = await moly.context.newPage();
  await page.goto("http://example.com/");
  await page.evaluate(() => {
    location.href = "http://old.reddit.com/r/all";
  });
  await expect(page.getByRole("heading")).toHaveText("reddit.com is blocked.");

  await page.goBack().catch(() => {});
  await page.goto("http://reddit.com/").catch(() => {}); // the wall cuts in
  await expect(page.getByRole("heading")).toHaveText("reddit.com is blocked.");
});

test("other sites stay open while one is walled", async ({ moly }) => {
  await moly.given(
    { ...RULES, "x.com": RULE },
    { "reddit.com": { usedMs: 5 * MINUTE } },
  );
  const page = await moly.context.newPage();
  for (const url of ["http://x.com/", "http://notreddit.com/"]) {
    await page.goto(url);
    await page.waitForTimeout(500);
    await expect(page).toHaveURL(url);
  }
});

test("the wall opens when a minute is back, and leads to the same page", async ({
  moly,
}) => {
  // The oldest minute leaves the window about 4 seconds from now.
  const usedMs = 5 * MINUTE;
  await moly.given(
    RULES,
    { "reddit.com": { usedMs, endedMs: 120 * MINUTE - 4 * MINUTE - 4000 } },
    { "reddit.com": true },
  );
  const page = await moly.context.newPage();
  await page.goto("http://www.reddit.com/r/all").catch(() => {});
  await expect(page.getByRole("heading")).toHaveText("reddit.com is blocked.");
  await expect(page.getByRole("button")).toHaveText("Go to a new tab");

  await expect(page.getByRole("heading")).toHaveText("reddit.com is open.", {
    timeout: 15_000,
  });
  await page.getByRole("button", { name: "Go to reddit.com" }).click();
  await expect(page).toHaveURL("http://www.reddit.com/r/all");
  await page.waitForTimeout(1000);
  await expect(page).toHaveURL("http://www.reddit.com/r/all");
});

test("the wall never leads to another site", async ({ moly }) => {
  await moly.given({});
  const page = await moly.context.newPage();
  await page.goto(
    `${moly.origin}/wall.html?site=reddit.com&url=http://evil.example/`,
  );
  await page.getByRole("button", { name: "Go to reddit.com" }).click();
  await expect(page).toHaveURL(/^https?:\/\/reddit\.com\/|^chrome-error:/);
});

test("the wall's button leaves for a new tab", async ({ moly }) => {
  await moly.given(RULES, { "reddit.com": { usedMs: 5 * MINUTE } });
  const page = await moly.context.newPage();
  await page.goto("http://reddit.com/").catch(() => {});
  await page.getByRole("button", { name: "Go to a new tab" }).click();
  await expect(page).toHaveURL(/^chrome:\/\/new-?tab/);
});
