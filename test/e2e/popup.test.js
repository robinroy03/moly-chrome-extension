import { expect, MINUTE, RULE, test } from "./moly.js";

test("block a site, change its limit, remove it", async ({ moly }) => {
  const popup = await moly.popup();
  await expect(popup.getByText("No sites yet.")).toBeVisible();

  await popup.getByRole("button", { name: "Block a site" }).click();
  await popup.getByLabel("Site").fill("https://www.reddit.com/r/all");
  await popup.getByRole("button", { name: "Save" }).click();
  const row = popup.getByRole("listitem");
  await expect(row).toContainText("reddit.com");
  await expect(row).toContainText("5 minutes left");
  await expect(row).toContainText("5 minutes in any 2 hours");
  expect((await moly.state()).rules).toEqual({ "reddit.com": RULE });

  await row.getByRole("button").click();
  await popup.getByLabel("Minutes allowed").fill("10");
  await popup.getByLabel("Window length").fill("90");
  await popup.getByLabel("Window unit").selectOption("minutes");
  await popup.getByRole("button", { name: "Save" }).click();
  await expect(row).toContainText("10 minutes in any 1 hour 30 minutes");

  await row.getByRole("button").click();
  await popup.getByRole("button", { name: "Remove" }).click();
  await expect(popup.getByText("No sites yet.")).toBeVisible();
  expect((await moly.state()).rules).toEqual({});
});

test("a limit that makes no sense isn't saved", async ({ moly }) => {
  const popup = await moly.popup();
  await popup.getByRole("button", { name: "Block a site" }).click();
  await popup.getByLabel("Site").fill("not a site");
  await popup.getByRole("button", { name: "Save" }).click();
  await expect(popup.getByRole("alert")).toContainText("isn't a website");

  await popup.getByLabel("Site").fill("reddit.com");
  await popup.getByLabel("Minutes allowed").fill("120");
  await popup.getByRole("button", { name: "Save" }).click();
  await expect(popup.getByRole("alert")).toContainText("longer");

  await popup.getByRole("button", { name: "Cancel" }).click();
  await expect(popup.getByText("No sites yet.")).toBeVisible();
  expect((await moly.state()).rules).toEqual({});
});

test("a spent site says when it's back", async ({ moly }) => {
  await moly.given(
    { "reddit.com": RULE, "chess.com": RULE },
    {
      "reddit.com": { usedMs: 5 * MINUTE },
      "chess.com": { usedMs: 2 * MINUTE },
    },
  );
  const popup = await moly.popup();
  const [chess, reddit] = [0, 1].map((n) => popup.getByRole("listitem").nth(n));
  await expect(chess).toContainText("3 minutes left");
  await expect(reddit).toContainText(/Blocked, back in 1 hour 5\d minutes/);
});

test.describe("with a seed file", () => {
  test.use({ seed: { "https://www.reddit.com": RULE, "x.com": RULE } });

  test("a new install starts with its limits", async ({ moly }) => {
    await expect
      .poll(async () => (await moly.state()).rules)
      .toEqual({ "reddit.com": RULE, "x.com": RULE });
  });
});
