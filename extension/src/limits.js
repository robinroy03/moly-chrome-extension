// Everything Moly decides, as pure functions (test/unit/limits.test.js).
// Nothing here touches Chrome: background.js feeds it what's on screen.

/**
 * "Allow `allowMin` minutes of use in any `windowMin` minutes."
 * @typedef {{ allowMin: number, windowMin: number }} Rule
 */
/** A stretch of use, [start, end) in epoch milliseconds. @typedef {[number, number]} Stretch */
/**
 * What is stored. `open` is the limited site in front, counted up to `seen`.
 * `spent` holds the walled sites.
 * @typedef {{
 *   rules: Record<string, Rule>,
 *   usage: Record<string, Stretch[]>,
 *   spent: Record<string, true>,
 *   open: { site: string, seen: number } | null,
 * }} State
 */
/** @typedef {{ site: string, rule: Rule, usedMs: number, spent: boolean, waitMs: number }} SiteStatus */

export const MINUTE = 60_000;
export const MAX_WINDOW_MIN = 7 * 24 * 60;

/** Use is remembered for the longest window there can be, so widening a limit counts it. */
const KEEP_MS = MAX_WINDOW_MIN * MINUTE;

/**
 * The longest silence that still counts as use. The heartbeat is every 30
 * seconds; after a longer gap the computer was asleep or Chrome was closed.
 */
export const MAX_GAP_MS = 90_000;

/** @type {State} */
export const EMPTY = { rules: {}, usage: {}, spent: {}, open: null };

/**
 * The site a typed address means: "https://www.reddit.com/r/all" is
 * "reddit.com". Null if it isn't a website.
 * @param {string} text
 */
export function parseSite(text) {
  const typed = text.trim();
  if (!typed || /\s/.test(typed)) return null;
  let url;
  try {
    url = new URL(
      /^[a-z][a-z\d+.-]*:\/\//i.test(typed)
        ? typed
        : `https://${typed.replace(/^\/\//, "")}`,
    );
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const host = url.hostname.replace(/\.$/, "").replace(/^www\.(?=.+\.)/, "");
  return host.includes(".") && !host.startsWith(".") ? host : null;
}

/**
 * The limited site a page belongs to, subdomains included. With limits on
 * both reddit.com and old.reddit.com, the closer one applies.
 * @param {string | undefined} url
 * @param {Record<string, Rule>} rules
 */
export function siteFor(url, rules) {
  const host = url ? parseSite(url) : null;
  if (!host) return null;
  let found = null;
  for (const site of Object.keys(rules)) {
    const match = host === site || host.endsWith(`.${site}`);
    if (match && (!found || site.length > found.length)) found = site;
  }
  return found;
}

/**
 * What's wrong with a limit, in words, or null if it's fine.
 * @param {Rule} rule
 */
export function ruleProblem({ allowMin, windowMin }) {
  if (!Number.isInteger(allowMin) || allowMin < 1)
    return "Allow at least 1 minute.";
  if (!Number.isInteger(windowMin) || windowMin < 1)
    return "The window needs a whole number.";
  if (windowMin > MAX_WINDOW_MIN) return "The window can be 7 days at most.";
  if (allowMin >= windowMin)
    return "The window has to be longer than the minutes in it.";
  return null;
}

/**
 * Milliseconds of use inside the window ending at `now`.
 * @param {Stretch[]} stretches
 * @param {number} windowMin
 * @param {number} now
 */
export function usedMs(stretches, windowMin, now) {
  const from = now - windowMin * MINUTE;
  let used = 0;
  for (const [start, end] of stretches)
    used += Math.max(0, Math.min(end, now) - Math.max(start, from));
  return used;
}

/**
 * How much has to come back before a walled site opens: a minute. Use ages
 * out a millisecond at a time, so opening at the first one would only wall
 * the site again a moment later.
 * @param {Rule} rule
 */
const backMs = (rule) => Math.min(MINUTE, rule.allowMin * MINUTE);

/**
 * Whether a site is walled. Once it is, it stays so until a minute is back.
 * @param {number} used
 * @param {Rule} rule
 * @param {boolean} already
 */
export function isSpent(used, rule, already) {
  const left = rule.allowMin * MINUTE - used;
  return left <= 0 || (already && left < backMs(rule));
}

/**
 * How long until a walled site opens. With no new use, use in the window
 * only falls, so this is a binary search for the first moment it's low enough.
 * @param {Stretch[]} stretches
 * @param {Rule} rule
 * @param {number} now
 */
export function waitMs(stretches, rule, now) {
  const target = rule.allowMin * MINUTE - backMs(rule);
  let lo = 0;
  let hi = rule.windowMin * MINUTE;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (usedMs(stretches, rule.windowMin, now + mid) <= target) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/**
 * The state at `now`, with `front` the limited site now in front (or null).
 * The time since the last look goes to the site that was in front until now.
 * @param {State} state
 * @param {string | null} front
 * @param {number} now
 * @returns {State}
 */
export function advance(state, front, now) {
  /** @type {State["usage"]} */
  const usage = {};
  for (const [site, stretches] of Object.entries(state.usage)) {
    const kept = stretches.filter(([, end]) => end > now - KEEP_MS);
    if (kept.length) usage[site] = kept;
  }

  const { open } = state;
  if (open && now > open.seen && now - open.seen <= MAX_GAP_MS) {
    const before = usage[open.site] ?? [];
    const last = before.at(-1);
    usage[open.site] =
      last?.[1] === open.seen
        ? [...before.slice(0, -1), [last[0], now]]
        : [...before, [open.seen, now]];
  }

  /** @type {State["spent"]} */
  const spent = {};
  for (const [site, rule] of Object.entries(state.rules)) {
    const used = usedMs(usage[site] ?? [], rule.windowMin, now);
    if (isSpent(used, rule, site in state.spent)) spent[site] = true;
  }

  return {
    rules: state.rules,
    usage,
    spent,
    open: front && !(front in spent) ? { site: front, seen: now } : null,
  };
}

/**
 * The state with a limit set, or removed if `rule` is null. Its use stays:
 * removing a limit and adding it again doesn't hand the minutes back.
 * @param {State} state
 * @param {string} site
 * @param {Rule | null} rule
 * @returns {State}
 */
export function withRule(state, site, rule) {
  const { [site]: _rule, ...rules } = state.rules;
  const { [site]: _spent, ...spent } = state.spent;
  return { ...state, rules: rule ? { ...rules, [site]: rule } : rules, spent };
}

/**
 * Every limited site, by name.
 * @param {State} state
 * @param {number} now
 * @returns {SiteStatus[]}
 */
export function statuses(state, now) {
  return Object.entries(state.rules)
    .map(([site, rule]) => {
      const stretches = state.usage[site] ?? [];
      const spent = site in state.spent;
      return {
        site,
        rule,
        usedMs: usedMs(stretches, rule.windowMin, now),
        spent,
        waitMs: spent ? waitMs(stretches, rule, now) : 0,
      };
    })
    .sort((a, b) => a.site.localeCompare(b.site));
}

/**
 * Milliseconds of allowance the site in front has left, or null if none is.
 * @param {State} state
 * @param {number} now
 */
export function leftMs(state, now) {
  const rule = state.open && state.rules[state.open.site];
  if (!state.open || !rule) return null;
  const stretches = state.usage[state.open.site] ?? [];
  return rule.allowMin * MINUTE - usedMs(stretches, rule.windowMin, now);
}

/**
 * The limits in a seed file (README, "Starting with a list"); anything
 * malformed is left out.
 * @param {unknown} seed
 * @returns {Record<string, Rule>}
 */
export function parseSeed(seed) {
  /** @type {Record<string, Rule>} */
  const rules = {};
  if (!seed || typeof seed !== "object") return rules;
  for (const [text, value] of Object.entries(seed)) {
    const site = parseSite(text);
    const rule = {
      allowMin: value?.allowMin,
      windowMin: value?.windowMin,
    };
    if (site && !ruleProblem(rule)) rules[site] = rule;
  }
  return rules;
}

/** Whole minutes for display, a started one counting. @param {number} ms */
export const ceilMin = (ms) => Math.ceil(ms / MINUTE);

/**
 * "1 hour 30 minutes".
 * @param {number} min
 */
export function formatSpan(min) {
  /** @type {[number, string][]} */
  const units = [
    [Math.floor(min / 1440), "day"],
    [Math.floor((min % 1440) / 60), "hour"],
    [min % 60, "minute"],
  ];
  const said = units
    .filter(([n]) => n > 0)
    .map(([n, unit]) => `${n} ${unit}${n === 1 ? "" : "s"}`);
  return said.join(" ") || "0 minutes";
}
