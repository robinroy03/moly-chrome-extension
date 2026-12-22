// The wall: the page a tab is sent to when its site's minutes are spent.
// It counts down by itself and only asks again when the wait is over.

import { ceilMin, formatSpan, siteFor } from "./limits.js";
import { ask, byId, iconUrl } from "./ui.js";

const query = new URLSearchParams(location.search);
const site = query.get("site") ?? "";
const page = query.get("url") ?? "";
// Only ever back to the page that was walled, never wherever a link says.
const back =
  siteFor(page, { [site]: { allowMin: 1, windowMin: 2 } }) === site
    ? page
    : `https://${site}`;

/** When the site opens; null once it's open. @type {number | null} */
let opensAt = null;

async function refresh() {
  const status = (await ask({ type: "status" })).find((s) => s.site === site);
  opensAt = status?.spent ? Date.now() + status.waitMs : null;
  render();
}

function render() {
  const open = opensAt === null;
  document.body.classList.toggle("ready", open);
  byId("title").textContent = open ? `${site} is open.` : `${site} is blocked.`;
  document.title = byId("title").textContent ?? "";
  const minutes = Math.max(1, ceilMin((opensAt ?? 0) - Date.now()));
  byId("wait").textContent = open
    ? "Some of your minutes are back."
    : `Try again in ${formatSpan(minutes)}.`;
  byId("hint").hidden = open;
  byId("back").hidden = !open;
  byId("leave").hidden = open;
}

byId("back-label").textContent = `Go to ${site}`;
byId("back").addEventListener("click", () => location.replace(back));
byId("leave").addEventListener("click", () =>
  chrome.tabs.update({ url: "chrome://newtab/" }),
);
/** @type {HTMLImageElement} */ (byId("icon")).src = iconUrl(site);

await refresh();
byId("wall").hidden = false;
setInterval(() => {
  if (opensAt === null) return;
  if (Date.now() >= opensAt) refresh();
  else render();
}, 1000);
// Back on this tab: the limit may have been changed in the meantime.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refresh();
});
