// The service worker: watches which site is in front, counts it, and puts
// the wall up. Chrome stops it when it's idle, so everything it knows is in
// chrome.storage, and an alarm wakes it while a limited site is in front.

import {
  advance,
  EMPTY,
  leftMs,
  parseSeed,
  siteFor,
  statuses,
  withRule,
} from "./limits.js";

/** @typedef {import("./limits.js").State} State */
/**
 * @typedef {{ type: "status" }
 *   | { type: "set", site: string, rule: import("./limits.js").Rule }
 *   | { type: "remove", site: string }} Message
 */

const HEARTBEAT = "heartbeat";
const WALL = chrome.runtime.getURL("wall.html");

/** The site in front, if it's limited: the focused window's active tab. @param {State} state */
async function siteInFront(state) {
  if ((await chrome.idle.queryState(60)) === "locked") return null;
  const window = await chrome.windows.getLastFocused().catch(() => null);
  if (!window?.focused) return null;
  const [tab] = await chrome.tabs.query({ active: true, windowId: window.id });
  return siteFor(tab?.url, state.rules);
}

/**
 * Walls the spent sites' tabs that can be seen or heard. The others get
 * their wall when they're switched to.
 * @param {State} state
 */
async function putWallsUp(state) {
  if (!Object.keys(state.spent).length) return;
  const tabs = await chrome.tabs.query({});
  await Promise.all(
    tabs.map(async (tab) => {
      const site = siteFor(tab.url, state.rules);
      if (!site || !(site in state.spent) || !tab.url) return;
      if (tab.id === undefined || !(tab.active || tab.audible)) return;
      const query = new URLSearchParams({ site, url: tab.url });
      // A tab closed in the meantime has nothing left to wall.
      await chrome.tabs
        .update(tab.id, { url: `${WALL}?${query}` })
        .catch(() => {});
    }),
  );
}

/** @type {ReturnType<typeof setTimeout> | undefined} */
let timer;

/**
 * Looks again when the site in front runs out. Alarms come every 30 seconds
 * at best, so the timer is for the moment itself.
 * @param {State} state
 */
async function lookAgain(state) {
  clearTimeout(timer);
  const left = leftMs(state, Date.now());
  if (left === null) {
    await chrome.alarms.clear(HEARTBEAT);
    return;
  }
  timer = setTimeout(look, Math.min(Math.max(left, 1000), 30_000));
  if (!(await chrome.alarms.get(HEARTBEAT)))
    await chrome.alarms.create(HEARTBEAT, { periodInMinutes: 0.5 });
}

/**
 * Counts up to now, applies `change`, and acts on the result.
 * @param {(state: State) => State} change
 */
async function step(change) {
  // One `now` for both halves: the next stretch starts where this one ends.
  const now = Date.now();
  const stored = /** @type {State} */ (await chrome.storage.local.get(EMPTY));
  const changed = change(advance(stored, null, now));
  const state = advance(changed, await siteInFront(changed), now);
  await chrome.storage.local.set(state);
  await putWallsUp(state);
  await lookAgain(state);
  return statuses(state, Date.now());
}

/** @type {Promise<unknown>} */
let queue = Promise.resolve();

/**
 * One step at a time: events overlap, and each step reads the stored state
 * and writes it back.
 * @param {(state: State) => State} [change]
 */
function look(change = (state) => state) {
  const result = queue.then(() => step(change));
  queue = result.catch((error) => console.error("Moly:", error));
  return result;
}

chrome.tabs.onActivated.addListener(() => void look());
chrome.tabs.onUpdated.addListener((_id, { url, audible }) => {
  if (url || audible) look();
});
chrome.tabs.onRemoved.addListener(() => void look());
chrome.windows.onFocusChanged.addListener(() => void look());
chrome.idle.onStateChanged.addListener(() => void look());
chrome.alarms.onAlarm.addListener(() => void look());
chrome.runtime.onStartup.addListener(() => void look());

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason !== "install") return;
  const seed = await fetch(chrome.runtime.getURL("seed.json"))
    .then((response) => response.json())
    .catch(() => null);
  const rules = parseSeed(seed);
  await look((state) => ({ ...state, rules: { ...rules, ...state.rules } }));
});

chrome.runtime.onMessage.addListener(
  (/** @type {Message} */ message, _sender, reply) => {
    look((state) => {
      if (message.type === "set")
        return withRule(state, message.site, message.rule);
      if (message.type === "remove") return withRule(state, message.site, null);
      return state;
    }).then(reply, () => reply(null));
    return true; // the reply comes later
  },
);
