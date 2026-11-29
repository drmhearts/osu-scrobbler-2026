"use strict";

const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const vm = require("node:vm");
const source = readFileSync(join(__dirname, "../addon/background.js"), "utf8");
const normal = (id, title = "Song") => ({id, title, status: "ranked", beatmaps: [{mode: "osu"}]});

function sandbox({pages = [], library = [], saved = {}, downloads = [], failures = [], signedIn = true, startTime} = {}) {
  const calls = [];
  let progress, events, handle, alarm, onAlarm, onStartup;
  let now = startTime ?? Date.now();
  const context = vm.createContext({
    AbortSignal, URLSearchParams,
    Date: class extends Date { static now() { return now; } },
    setTimeout: (fn, delay) => { now += delay; return setImmediate(fn); },
    DOMParser: class {
      parseFromString() {
        return {querySelector: () => ({textContent: signedIn ? '{"id":42}' : "{}"})};
      }
    },
    fetch: async url => {
      calls.push(["fetch", url]);
      return {
        status: 200, url, ok: true, headers: {get: () => null},
        text: async () => "",
        json: async () => ({beatmapsets: [], search: {sort: "ranked_desc"}, ...pages.shift()})
      };
    },
    browser: {
      storage: {
        local: {
          get: async () => structuredClone(saved),
          set: async values => Object.assign(saved, structuredClone(values)),
          remove: async key => { delete saved[key]; }
        }
      },
      webRequest: {onHeadersReceived: {addListener: fn => events = fn}},
      alarms: {
        onAlarm: {addListener: fn => onAlarm = fn},
        create: (name, {when}) => { alarm = {name, when}; },
        clear: async () => { alarm = null; }
      },
      runtime: {
        id: "ranked-maps@osu-life-hacks",
        onMessage: {addListener: fn => handle = fn},
        onStartup: {addListener: fn => onStartup = fn},
        sendMessage: async message => { progress = message.state; },
        sendNativeMessage: async (_, data) => {
          calls.push([data.action, data.action === "library" ? Array.from(data.ids) : data.id]);
          return {ok: true, ids: library};
        }
      },
      downloads: {
        search: async q => q.id ? [{state: "complete", filename: "C:\\Downloads\\osu-ranked-maps\\7.osz", exists: true}]
          : downloads.filter(item => item.url === q.url),
        download: async options => {
          calls.push(["download", options.url]);
          const failure = failures.shift();
          if (failure) {
            const {statusCode, retry} = failure;
            const responseHeaders = retry ? [{name: "Retry-After", value: retry}] : [];
            events({url: options.url, statusCode, responseHeaders});
            throw Error("download rejected");
          }
          return 1;
        },
        cancel: async () => {}
      }
    }
  });
  vm.runInContext(source, context);
  return {
    context, saved, calls,
    get alarm() { return alarm; },
    get now() { return now; },
    start: (amount = 1, skip = true) => handle({action: "start", amount, skip}),
    stop: () => handle({action: "stop"}),
    status: () => handle({action: "status"}),
    startup: () => onStartup(),
    async fireAlarm(time = alarm.when) {
      now = time;
      const fired = alarm;
      alarm = null;
      await onAlarm(fired);
    },
    async finish(paused = false) {
      for (let i = 0; i < 1000 && (!progress || (paused ? !alarm : progress.running)); i++) {
        await new Promise(resolve => setImmediate(resolve));
      }
      assert.equal(progress?.running, paused);
      return progress;
    }
  };
}

test("ranked standard only and title toggle also checks Unicode titles", () => {
  const {context} = sandbox();
  const eligible = vm.runInContext("eligible", context);
  assert.equal(eligible(normal(1, "ABC (TV-Size)"), true), false);
  assert.equal(eligible({...normal(1), title_unicode: "ABC (Ｃｕｔ Ｖｅｒ．)"}, true), false);
  assert.equal(eligible(normal(1, "ABC (TV Size)"), false), true);
  assert.equal(eligible(normal(1, "ABC shortcut version"), true), true);
  assert.equal(eligible({...normal(1), beatmaps: [{mode: "mania"}, {mode: "osu", convert: true}]}, false), false);
  assert.equal(eligible({...normal(1), status: "loved"}, false), false);
  assert.equal(eligible({...normal(1), availability: {download_disabled: true}}, false), false);
});

test("newest eligible downloads skip existing, remembered and repeated IDs", async () => {
  const app = sandbox({
    pages: [{beatmapsets: [normal(10), normal(9), normal(8, "Song (TV Size)"), normal(9)], cursor_string: "p2"},
            {beatmapsets: [normal(9), normal(7), normal(6)]}],
    library: [9], saved: {completed: {10: true}}
  });
  await app.start();
  await app.start(); // A second popup cannot start an overlapping batch.
  const result = await app.finish();
  assert.match(result.text, /1 of 1 sent/);
  assert.deepEqual(app.calls.filter(([action]) => action !== "fetch"), [
    ["library", [9]], ["library", [7, 6]],
    ["download", "https://osu.ppy.sh/beatmapsets/7/download"], ["import", 7]
  ]);
  assert.equal(app.saved.completed[7], true);
  assert.match(app.calls.filter(([action]) => action === "fetch").at(-1)[1], /cursor_string=p2/);
});

test("reuses a staged Firefox download across browser restarts", async () => {
  const app = sandbox({pages: [{beatmapsets: [normal(7)]}], downloads: [{
    state: "complete", exists: true, url: "https://osu.ppy.sh/beatmapsets/7/download",
    filename: "C:\\Users\\test\\Downloads\\osu-ranked-maps\\7(1).osz"
  }]});
  await app.start();
  assert.equal((await app.finish()).done, 1);
  assert.equal(app.calls.some(([action]) => action === "download"), false);
});

test("a batch can download more than six sets and continue beyond three pages", async () => {
  const now = Date.now();
  const app = sandbox({
    pages: Array.from({length: 4}, (_, i) => ({
      beatmapsets: [normal(10 - i * 2), normal(9 - i * 2)],
      cursor_string: i < 3 ? "p" + (i + 2) : null
    })),
    saved: {requests: Array(6).fill(now - 1000)}, startTime: now
  });
  await app.start(8);
  assert.equal((await app.finish()).done, 8);
  assert.deepEqual(app.calls.filter(([action]) => action === "import").map(([, id]) => id),
    [10, 9, 8, 7, 6, 5, 4, 3]);
});

test("a rate-limited batch preserves progress and resumes the same set after Firefox restarts", async () => {
  const app = sandbox({
    pages: [{beatmapsets: [normal(7), normal(6), normal(5)]}],
    failures: [null, {statusCode: 429, retry: "1800"}]
  });
  await app.start(2);
  assert.match((await app.finish(true)).text, /osu! rate limit. Paused until/);
  assert.equal(app.saved.job.done, 1);
  assert.equal(app.saved.completed[7], true);
  assert.equal(app.saved.cooldown, app.now + 1800_000);
  assert.equal(app.alarm.when, app.saved.cooldown);
  const count = app.calls.length;
  await app.start(99);
  assert.equal((await app.status()).total, 2);
  assert.equal(app.calls.length, count);

  const reopened = sandbox({saved: app.saved, startTime: app.saved.cooldown - 500});
  await reopened.startup();
  assert.equal(reopened.alarm.when, app.alarm.when);
  await reopened.fireAlarm(app.alarm.when - 1);
  assert.equal(reopened.calls.length, 0);
  await reopened.fireAlarm();
  assert.equal((await reopened.finish()).done, 2);
  assert.deepEqual(reopened.calls.filter(([action]) => action === "import"), [["import", 6]]);
  assert.equal(app.saved.job, undefined);
});

test("stop cancels the pending batch and preserves the server cooldown", async () => {
  const app = sandbox({
    pages: [{beatmapsets: [normal(7)]}], failures: [{statusCode: 429}]
  });
  await app.start();
  await app.finish(true);
  assert.equal(app.saved.cooldown, app.now + 3600_000);
  await app.stop();
  assert.equal(app.alarm, null);
  assert.equal(app.saved.job, undefined);
  assert.equal(app.saved.cooldown, app.now + 3600_000);
  const count = app.calls.length;
  await app.start(30);
  assert.equal((await app.finish(true)).total, 30);
  assert.equal(app.calls.length, count);
});

test("expired session stops before search or a native call", async () => {
  const app = sandbox({signedIn: false});
  await app.start();
  assert.match((await app.finish()).text, /Sign in on osu.ppy.sh/);
  assert.equal(app.calls.length, 1);
});
