"use strict";

const OSU = "https://osu.ppy.sh";
const HOST = "osu_ranked_maps";
const FILTERS = "m=0&s=ranked&sort=ranked_desc";
const MAX_AMOUNT = 6;
const HOUR = 60 * 60 * 1000;
const GAP = 12_000;
const SIGN_IN = "Sign in on osu.ppy.sh in this Firefox profile and complete any website verification, then try again.";
const PHRASE = /(?:^|[^\p{L}\p{N}])(?:tv[\s._–—-]*size|cut[\s._–—-]*ver(?:sion)?)(?=$|[^\p{L}\p{N}])/iu;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

let state = {running: false, done: 0, total: 0, text: "Ready."};
let cancelled = false;
let watchedDownload = null;

function progress(text, changes = {}) {
  state = {...state, ...changes, text};
  browser.runtime.sendMessage({action: "progress", state}).catch(() => {});
}

function retryTime(value, fallback) {
  const now = Date.now();
  if (value && /^\d+$/.test(value.trim())) {
    const time = now + Number(value) * 1000;
    if (Number.isFinite(time)) return Math.max(now + GAP, time);
  }
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? Math.max(now + GAP, time) : now + fallback;
}

async function cooldown(time, reason) {
  await browser.storage.local.set({cooldown: time, cooldownReason: reason});
  throw new Error(reason + " Try again after " + new Date(time).toLocaleTimeString() + ".");
}

async function checkResponse(status, retry) {
  if (status === 429) await cooldown(retryTime(retry, HOUR), "osu! limited downloads.");
  if (status >= 500) await cooldown(retryTime(retry, 5 * 60 * 1000), "The osu! server is temporarily unavailable.");
  if (status === 401 || status === 403) throw new Error(SIGN_IN);
}

async function website(path, accept) {
  const response = await fetch(OSU + path, {
    credentials: "include", redirect: "error", cache: "no-store",
    headers: accept === "application/json"
      ? {Accept: accept, "X-Requested-With": "XMLHttpRequest"}
      : {Accept: accept},
    signal: AbortSignal.timeout(20_000)
  }).catch(() => { throw new Error("Could not reach osu! in Firefox. Check the website and try again."); });
  await checkResponse(response.status, response.headers.get("Retry-After"));
  if (!response.ok) throw new Error("The osu! website could not complete the request.");
  return response;
}

async function confirmSignIn() {
  const response = await website("/beatmapsets?" + FILTERS, "text/html");
  const doc = new DOMParser().parseFromString(await response.text(), "text/html");
  let user;
  try { user = JSON.parse(doc.querySelector("#json-current-user")?.textContent || "null"); }
  catch { /* The page was not a signed-in osu! page. */ }
  if (!Number.isSafeInteger(user?.id) || user.id <= 0) throw new Error(SIGN_IN);
  return response.url;
}

function eligible(set, skip) {
  const standard = Array.isArray(set?.beatmaps) &&
    set.beatmaps.some(map => (map.mode_int === 0 || map.mode === "osu") && map.convert !== true);
  return standard && Number.isSafeInteger(set.id) && set.id > 0 && set.status === "ranked" &&
    !set.availability?.download_disabled &&
    !(skip && [set.title, set.title_unicode].some(title => PHRASE.test(String(title || "").normalize("NFKC"))));
}

async function search(cursor) {
  const query = new URLSearchParams(FILTERS);
  if (cursor) query.set("cursor_string", cursor);
  const response = await website("/beatmapsets/search?" + query, "application/json");
  const page = await response.json().catch(() => { throw new Error(SIGN_IN); });
  if (!Array.isArray(page.beatmapsets) || page.error || page.search?.sort !== "ranked_desc") {
    throw new Error("osu! did not return the expected ranked list. Check the website before retrying.");
  }
  return page;
}

// Observe only the osu! request for the archive we started. Never alter responses.
browser.webRequest.onHeadersReceived.addListener(details => {
  if (watchedDownload?.url === details.url &&
      (details.statusCode >= 400 || details.responseHeaders?.some(h => h.name.toLowerCase() === "retry-after"))) {
    watchedDownload.status = details.statusCode;
    watchedDownload.retry = details.responseHeaders?.find(h => h.name.toLowerCase() === "retry-after")?.value;
  }
}, {urls: [OSU + "/beatmapsets/*/download"]}, ["responseHeaders"]);

async function limit() {
  const saved = await browser.storage.local.get(["requests", "cooldown", "cooldownReason"]);
  if (saved.cooldown > Date.now()) {
    throw new Error(saved.cooldownReason + " Try again after " + new Date(saved.cooldown).toLocaleTimeString() + ".");
  }
  const requests = (saved.requests || []).filter(time => time > Date.now() - HOUR);
  if (requests.length >= MAX_AMOUNT) {
    throw new Error("This add-on's download limit will reset at " + new Date(requests[0] + HOUR).toLocaleTimeString() + ".");
  }
  return requests;
}

async function reserveDownload() {
  const requests = await limit();
  const delay = Math.max(0, (requests.at(-1) || 0) + GAP - Date.now());
  if (delay) {
    progress("Waiting before the next download…");
    for (let elapsed = 0; elapsed < delay && !cancelled; elapsed += 500) {
      await sleep(Math.min(500, delay - elapsed));
    }
  }
  if (cancelled) return false;
  await browser.storage.local.set({requests: [...requests, Date.now()]});
  return true;
}

async function archive(set, referer) {
  const url = OSU + "/beatmapsets/" + set.id + "/download";
  // Firefox may forget the initiating extension after restart. Check our
  // staging name and source together; the helper still validates the archive.
  const name = new RegExp("[\\\\/]osu-ranked-maps[\\\\/]" + set.id + "(?:\\s*\\([0-9]+\\))?\\.osz$", "i");
  const prior = await browser.downloads.search({url, incognito: false, orderBy: ["-startTime"]});
  const existing = prior.find(item =>
    name.test(item.filename) && (!item.byExtensionId || item.byExtensionId === browser.runtime.id) &&
    (item.state === "in_progress" || (item.state === "complete" && item.exists)));
  if (existing?.state === "complete") return existing.filename;
  if (!existing && !await reserveDownload()) return null;
  progress("Downloading " + set.title + "…");
  watchedDownload = {url};
  let id;
  try {
    id = existing?.id ?? await browser.downloads.download({
      url, filename: "osu-ranked-maps/" + set.id + ".osz", saveAs: false,
      conflictAction: "uniquify", allowHttpErrors: false,
      headers: [{name: "Referer", value: referer}]
    });
    const deadline = Date.now() + 15 * 60 * 1000;
    while (!cancelled && Date.now() < deadline) {
      const [item] = await browser.downloads.search({id});
      if (item?.state === "complete" && item.exists) return item.filename;
      if (!item || item.state === "interrupted") break;
      await sleep(750);
    }
    await browser.downloads.cancel(id).catch(() => {});
  } catch {
    // Firefox may reject before assigning a download ID (e.g. HTTP 429).
  } finally {
    const {status, retry} = watchedDownload;
    watchedDownload = null;
    await checkResponse(status, retry);
  }
  if (cancelled) return null;
  await cooldown(Date.now() + 60_000, "Firefox could not download the archive. Check osu! sign-in and Firefox Downloads.");
}

async function native(request) {
  const result = await browser.runtime.sendNativeMessage(HOST, request)
    .catch(() => { throw new Error("Windows helper unavailable. Run the add-on setup again."); });
  if (!result.ok) throw new Error(result.error || "The Windows helper could not finish.");
  return result;
}

async function run({amount, skip}) {
  let done = 0;
  let text;
  try {
    await browser.storage.local.set({options: {amount, skip}});
    const {cooldown: blockedUntil, cooldownReason} = await browser.storage.local.get(["cooldown", "cooldownReason"]);
    if (blockedUntil > Date.now())
      throw new Error(cooldownReason + " Try again after " + new Date(blockedUntil).toLocaleTimeString() + ".");
    const saved = await browser.storage.local.get("completed");
    const completed = saved.completed || {};
    const referer = await confirmSignIn();
    let cursor = null;
    const seen = new Set();
    const cursors = new Set();
    // A batch is small. Cap search depth to avoid crawling the catalog.
    for (let i = 0; i < 3 && !cancelled && done < amount; i++) {
      const page = await search(cursor);
      const candidates = [];
      for (const set of page.beatmapsets) {
        if (eligible(set, skip) && !seen.has(set.id) && !completed[set.id]) candidates.push(set);
        seen.add(set?.id);
      }
      if (!cancelled && candidates.length) {
        progress("Checking your lazer library…");
        const library = await native({action: "library", ids: candidates.map(set => set.id)});
        const installed = new Set(library.ids);
        for (const set of candidates) {
          if (cancelled || done >= amount) break;
          if (installed.has(set.id)) continue;
          const path = await archive(set, referer);
          if (!path || cancelled) break;
          // The helper validates set ID and mode, then asks lazer to import.
          await native({action: "import", id: set.id, path});
          completed[set.id] = true;
          await browser.storage.local.set({completed});
          progress("Sent " + set.title + " to lazer for import.", {done: ++done});
        }
      }
      cursor = page.cursor_string;
      if (!cursor || cursors.has(cursor)) break;
      cursors.add(cursor);
      if (i < 2 && !cancelled && done < amount) await sleep(1250);
    }
    text = cancelled ? "Stopped. " : "";
    text += done ? done + " of " + amount + " sent to lazer for import." :
      (cancelled ? "No new maps sent." : "No new matching beatmapsets in the recent results.");
  } catch (error) {
    text = (done ? done + " sent. " : "") + (error.message || "The batch stopped.");
  } finally {
    progress(text, {running: false, done});
  }
}

browser.runtime.onMessage.addListener(request => {
  if (request.action === "status") return Promise.resolve(state);
  if (request.action === "stop") {
    cancelled = true;
    return Promise.resolve(state);
  }
  if (request.action === "start" && !state.running &&
      Number.isInteger(request.amount) && request.amount >= 1 && request.amount <= MAX_AMOUNT &&
      typeof request.skip === "boolean") {
    cancelled = false;
    progress("Checking recent ranked maps…", {running: true, done: 0, total: request.amount});
    void run(request);
  }
  return Promise.resolve(state);
});
