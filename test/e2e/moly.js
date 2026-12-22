// A Chromium with Moly in it, and a stand-in for the whole web: every
// address is answered by a local server, so no test needs the network.

import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test as base, chromium, expect } from "@playwright/test";

/** @typedef {import("../../extension/src/limits.js").State} State */

const EXTENSION = join(import.meta.dirname, "../../extension");
export const MINUTE = 60_000;
export const RULE = { allowMin: 5, windowMin: 120 };

class Moly {
  /**
   * @param {import("@playwright/test").BrowserContext} context
   * @param {import("@playwright/test").Worker} worker
   */
  constructor(context, worker) {
    this.context = context;
    this.worker = worker;
    this.origin = `chrome-extension://${new URL(worker.url()).host}`;
  }

  /** What's stored. @returns {Promise<State>} */
  state() {
    return this.worker.evaluate(() => chrome.storage.local.get());
  }

  /**
   * Starts from these limits, with `usedMs` of use that ended `endedMs` ago.
   * @param {State["rules"]} rules
   * @param {Record<string, { usedMs: number, endedMs?: number }>} [use]
   * @param {State["spent"]} [spent] the sites already walled
   */
  async given(rules, use = {}, spent = {}) {
    const now = Date.now();
    const usage = Object.fromEntries(
      Object.entries(use).map(([site, { usedMs, endedMs = 0 }]) => [
        site,
        [[now - endedMs - usedMs, now - endedMs]],
      ]),
    );
    const state = { rules, usage, spent, open: null };
    // A step already under way would write its older state over this one, so
    // it's written until it stays.
    await expect(async () => {
      await this.worker.evaluate((s) => chrome.storage.local.set(s), state);
      await new Promise((done) => setTimeout(done, 150));
      expect((await this.state()).rules).toEqual(rules);
    }).toPass({ timeout: 5000 });
  }

  /** The popup's page, in a tab. */
  async popup() {
    const page = await this.context.newPage();
    await page.setViewportSize({ width: 370, height: 600 });
    await page.goto(`${this.origin}/popup.html`);
    return page;
  }
}

/**
 * @type {import("@playwright/test").TestType<
 *   import("@playwright/test").PlaywrightTestArgs & { seed: unknown, moly: Moly },
 *   import("@playwright/test").PlaywrightWorkerArgs
 * >}
 */
export const test = base.extend({
  seed: [undefined, { option: true }],

  moly: async ({ seed }, use) => {
    const dir = await mkdtemp(join(tmpdir(), "moly-"));
    const extension = join(dir, "extension");
    // A copy without this machine's own seed.json.
    await cp(EXTENSION, extension, {
      recursive: true,
      filter: (path) => !path.endsWith("seed.json"),
    });
    if (seed)
      await writeFile(join(extension, "seed.json"), JSON.stringify(seed));

    const server = createServer((request, response) => {
      response.setHeader("content-type", "text/html");
      response.end(`<title>${request.headers.host}</title><h1>A page</h1>`);
    });
    await new Promise((done) =>
      server.listen(0, "127.0.0.1", () => done(null)),
    );
    const address = /** @type {import("node:net").AddressInfo} */ (
      server.address()
    );

    const context = await chromium.launchPersistentContext(
      join(dir, "profile"),
      {
        // Extensions need the full browser, not Playwright's headless shell.
        ...(process.env.CHROMIUM_PATH
          ? { executablePath: process.env.CHROMIUM_PATH }
          : { channel: "chromium" }),
        args: [
          `--disable-extensions-except=${extension}`,
          `--load-extension=${extension}`,
          `--host-resolver-rules=MAP * 127.0.0.1:${address.port}`,
        ],
      },
    );
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent("serviceworker"));
    // Installed: the first step has written its state.
    await expect
      .poll(() => worker.evaluate(() => chrome.storage.local.get("rules")))
      .toHaveProperty("rules");

    await use(new Moly(context, worker));

    await context.close();
    server.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  },
});

export { expect };
