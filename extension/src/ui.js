// What the popup and the wall share.

/** @typedef {import("./limits.js").SiteStatus} SiteStatus */

/**
 * The element with this id.
 * @template {HTMLElement} [T=HTMLElement]
 * @param {string} id
 */
export function byId(id) {
  const element = document.getElementById(id);
  if (!element) throw new Error(`No #${id}`);
  return /** @type {T} */ (element);
}

/**
 * Asks the service worker, which answers with every limited site.
 * @param {import("./background.js").Message} message
 * @returns {Promise<SiteStatus[]>}
 */
export async function ask(message) {
  const answer = await chrome.runtime.sendMessage(message);
  if (!answer) throw new Error("Moly's service worker failed");
  return answer;
}

/** The site's icon, from Chrome's own cache. @param {string} site */
export function iconUrl(site) {
  const query = new URLSearchParams({ pageUrl: `https://${site}`, size: "64" });
  return chrome.runtime.getURL(`_favicon/?${query}`);
}
