// The popup: the limited sites, and the form that sets a limit.

import {
  ceilMin,
  formatSpan,
  MINUTE,
  parseSite,
  ruleProblem,
} from "./limits.js";
import { ask, byId, iconUrl } from "./ui.js";

/** @typedef {import("./limits.js").SiteStatus} SiteStatus */

const home = byId("home");
const editor = byId("editor");
const siteInput = /** @type {HTMLInputElement} */ (byId("site"));
const allowInput = /** @type {HTMLInputElement} */ (byId("allow"));
const windowInput = /** @type {HTMLInputElement} */ (byId("window"));
const unitInput = /** @type {HTMLSelectElement} */ (byId("unit"));
const problem = byId("problem");
const rowTemplate = /** @type {HTMLTemplateElement} */ (byId("row"));

const NEW_RULE = { allowMin: 5, windowMin: 120 };

/** @type {SiteStatus[]} */
let sites = [];
/** The site whose limit is being changed; null when adding one. @type {string | null} */
let editing = null;

/** @param {SiteStatus} status */
function stateText({ rule, usedMs, spent, waitMs }) {
  if (spent) return `Blocked, back in ${formatSpan(ceilMin(waitMs))}`;
  return `${formatSpan(ceilMin(rule.allowMin * MINUTE - usedMs))} left`;
}

/** @param {SiteStatus} status */
function row(status) {
  const { site, rule, usedMs, spent } = status;
  const item = /** @type {DocumentFragment} */ (
    rowTemplate.content.cloneNode(true)
  );
  /** @param {string} selector */
  const find = (selector) =>
    /** @type {HTMLElement} */ (item.querySelector(selector));
  find("li").classList.toggle("spent", spent);
  /** @type {HTMLImageElement} */ (find("img")).src = iconUrl(site);
  find(".name").textContent = site;
  find(".state").textContent = stateText(status);
  find(".bar span").style.width =
    `${spent ? 100 : Math.min(100, (usedMs / (rule.allowMin * MINUTE)) * 100)}%`;
  find(".rule").textContent =
    `${formatSpan(rule.allowMin)} in any ${formatSpan(rule.windowMin)}`;
  find("button").addEventListener("click", () => showEditor(status));
  return item;
}

function showHome() {
  editor.hidden = true;
  home.hidden = false;
  byId("count").textContent = sites.length ? String(sites.length) : "";
  byId("empty").hidden = sites.length > 0;
  byId("sites").replaceChildren(...sites.map(row));
}

/** @param {SiteStatus | null} status */
async function showEditor(status) {
  editing = status?.site ?? null;
  const { allowMin, windowMin } = status?.rule ?? NEW_RULE;
  const unit = [1440, 60].find((size) => windowMin % size === 0) ?? 1;
  byId("editor-title").textContent = editing ?? "Block a site";
  byId("site-field").hidden = editing !== null;
  byId("remove").hidden = editing === null;
  siteInput.value = editing ?? (await siteOfThisTab());
  allowInput.value = String(allowMin);
  windowInput.value = String(windowMin / unit);
  unitInput.value = String(unit);
  problem.textContent = "";
  home.hidden = true;
  editor.hidden = false;
  (editing ? allowInput : siteInput).select();
}

/** The site the popup was opened over, to start from, unless it has a limit. */
async function siteOfThisTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const site = tab?.url ? parseSite(tab.url) : null;
  return site && !sites.some((status) => status.site === site) ? site : "";
}

editor.addEventListener("submit", async (event) => {
  event.preventDefault();
  const site = editing ?? parseSite(siteInput.value);
  const rule = {
    allowMin: allowInput.valueAsNumber,
    windowMin: windowInput.valueAsNumber * Number(unitInput.value),
  };
  const wrong = site
    ? ruleProblem(rule)
    : "That isn't a website. Try something like reddit.com.";
  problem.textContent = wrong ?? "";
  if (!site || wrong) return;
  sites = await ask({ type: "set", site, rule });
  showHome();
});

byId("remove").addEventListener("click", async () => {
  if (!editing) return;
  sites = await ask({ type: "remove", site: editing });
  showHome();
});
byId("cancel").addEventListener("click", showHome);
byId("add").addEventListener("click", () => showEditor(null));

sites = await ask({ type: "status" });
showHome();
