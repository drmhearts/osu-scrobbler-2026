"use strict";

const OSU = "https://osu.ppy.sh";
const HOST = "osu_ranked_maps";
const FILTERS = "m=0&s=ranked&sort=ranked_desc";
const HOUR = 60 * 60 * 1000;
const GAP = 12_000;
const RESUME_ALARM = "resume-ranked-maps";
const SIGN_IN = "Sign in on osu.ppy.sh in this Firefox profile and complete any website verification, then try again.";
const PHRASE = /(?:^|[^\p{L}\p{N}])(?:tv[\s._–—-]*size|cut[\s._–—-]*ver(?:sion)?)(?=$|[^\p{L}\p{N}])/iu;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

let state = {running: false, done: 0, total: 0, text: "Ready."};
let cancelled = false;
let worker = null;
let commands = Promise.resolve();
let watchedDownload = null;

function progress(text, changes = {}) {
  state = {...state, ...changes, text};
  browser.runtime.sendMessage({action: "progress", state}).catch(() => {});
}

function retryTime(value, fallback) {
  const now = Date.now();
  if (value && /^\d+$/.test(value.trim())) {
    const time = now + Number(value) * 1000;
    if (time <= 8.64e15) return Math.max(now + GAP, time);
  }
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? Math.max(now + GAP, time) : now + fallback;
}

class Cooldown extends Error {
  constructor(reason, until) {
    super(reason);
    this.until = until;
  }
}

function checkResponse(status, retry) {
  if (status === 429) throw new Cooldown("osu! rate limit.", retryTime(retry, HOUR));
  if (status === 503 && retry) throw new Cooldown("osu! asked us to wait.", retryTime(retry, 5 * 60 * 1000));
  if (status >= 500) throw new Error("The osu! server is temporarily unavailable. Try again later.");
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
  checkResponse(response.status, response.headers.get("Retry-After"));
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

async function reserveDownload() {
  const {lastRequest = 0} = await browser.storage.local.get("lastRequest");
  const delay = Math.max(0, lastRequest + GAP - Date.now());
  if (delay) {
    progress("Waiting before the next download…");
    for (let elapsed = 0; elapsed < delay && !cancelled; elapsed += 500) {
      await sleep(Math.min(500, delay - elapsed));
    }
  }
  if (cancelled) return false;
  await browser.storage.local.set({lastRequest: Date.now()});
  return !cancelled;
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
  let downloadError;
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
      if (!item || item.state === "interrupted") {
        downloadError = item?.error;
        break;
      }
      await sleep(750);
    }
    await browser.downloads.cancel(id).catch(() => {});
  } catch (error) {
    // Firefox may reject before assigning a download ID (e.g. HTTP 429).
    downloadError = error?.message;
  } finally {
    const {status, retry} = watchedDownload;
    watchedDownload = null;
    checkResponse(status, retry);
  }
  if (cancelled) return null;
  if (downloadError === "SERVER_TOO_MANY_REQUESTS") checkResponse(429);
  throw new Error("Firefox could not download the archive. Check osu! sign-in and Firefox Downloads.");
}

async function native(request) {
  const result = await browser.runtime.sendNativeMessage(HOST, request)
    .catch(() => { throw new Error("Windows helper unavailable. Run the add-on setup again."); });
  if (!result.ok) throw new Error(result.error || "The Windows helper could not finish.");
  return result;
}

function scheduleResume(job, time, reason) {
  browser.alarms.create(RESUME_ALARM, {when: time});
  const resume = new Date(time).toLocaleString(undefined, {dateStyle: "short", timeStyle: "short"});
  progress(reason + " Paused until " + resume + ". The batch will resume automatically.",
    {running: true, done: job.done, total: job.amount});
}

async function getNextPage(job, completed, knownInstalled) {
  const page = await search(job.cursor);
  const candidates = new Map();
  for (const set of page.beatmapsets) {
    if (eligible(set, job.skip) && !completed[set.id] && !knownInstalled.has(set.id))
      candidates.set(set.id, {id: set.id, title: set.title});
  }
  job.pending = [...candidates.values()];
  const next = page.cursor_string;
  if (typeof next !== "string" || !next || job.visited.includes(next)) {
    job.exhausted = true;
  } else {
    job.cursor = next;
    job.visited.push(next);
  }
  await browser.storage.local.set({job});
}

async function run(job) {
  let message;
  try {
    const {completed = {}} = await browser.storage.local.get("completed");
    const knownInstalled = new Set();
    const referer = await confirmSignIn();
    while (!cancelled && job.done < job.amount) {
      if (!job.pending.length) {
        if (job.exhausted) break;
        if (job.cursor) await sleep(1250);
        if (cancelled) break;
        await getNextPage(job, completed, knownInstalled);
      }
      if (cancelled || !job.pending.length) continue;
      progress("Checking your lazer library…");
      const library = await native({action: "library", ids: job.pending.map(set => set.id)});
      for (const id of library.ids) knownInstalled.add(id);
      job.pending = job.pending.filter(set => !knownInstalled.has(set.id) && !completed[set.id]);
      while (!cancelled && job.pending.length && job.done < job.amount) {
        const [set] = job.pending;
        const path = await archive(set, referer);
        if (!path || cancelled) break;
        await native({action: "import", id: set.id, path});
        completed[set.id] = true;
        job.pending.shift();
        job.done++;
        await browser.storage.local.set({job, completed});
        progress("Sent " + set.title + " to lazer for import.", {done: job.done});
      }
    }
    message = job.done ? job.done + " of " + job.amount + " sent to lazer for import." :
      "No new matching beatmapsets.";
  } catch (error) {
    if (error instanceof Cooldown) {
      await browser.storage.local.set({job, cooldown: error.until, cooldownReason: error.message});
      if (!cancelled) {
        scheduleResume(job, error.until, error.message);
        return;
      }
    }
    message = (job.done ? job.done + " sent. " : "") + (error.message || "The batch stopped.");
  }
  await browser.storage.local.remove("job");
  progress(cancelled ? "Stopped. " + job.done + " sent to lazer for import." : message,
    {running: false, done: job.done, total: job.amount});
}

async function restore() {
  if (worker) return;
  const {job, cooldown, cooldownReason} = await browser.storage.local.get(["job", "cooldown", "cooldownReason"]);
  if (!job) return;
  if (cooldown > Date.now()) {
    scheduleResume(job, cooldown, cooldownReason);
    return;
  }
  cancelled = false;
  progress("Checking recent ranked maps…", {running: true, done: job.done, total: job.amount});
  worker = run(job).catch(() => {
    progress("Could not save batch progress. Check Firefox extension storage.", {running: false});
  }).finally(() => { worker = null; });
}

// The active worker runs independently. Serialize commands so alarms, startup
// and multiple popups cannot claim the same checkpoint at the same time.
function command(task) {
  const next = commands.then(task);
  commands = next.catch(() => {});
  return next;
}

browser.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === RESUME_ALARM) return command(restore);
});
browser.runtime.onStartup.addListener(() => command(restore));
browser.runtime.onMessage.addListener(request => {
  if (!["start", "status", "stop"].includes(request.action)) return undefined;
  return command(async () => {
    if (request.action === "stop") {
      cancelled = true;
      if (worker) await worker;
      await browser.storage.local.remove("job");
      await browser.alarms.clear(RESUME_ALARM);
      progress("Stopped. " + state.done + " sent to lazer for import.", {running: false});
      return state;
    }
    if (request.action === "start" && !worker &&
        Number.isSafeInteger(request.amount) && request.amount >= 1 && typeof request.skip === "boolean") {
      const {job} = await browser.storage.local.get("job");
      if (!job) {
        const options = {amount: request.amount, skip: request.skip};
        await browser.storage.local.set({options, job: {
          ...options, done: 0, cursor: null, pending: [], visited: [], exhausted: false
        }});
      }
    }
    await restore();
    return state;
  });
});
