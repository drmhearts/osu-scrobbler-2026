"use strict";

const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const vm = require("node:vm");
const source = readFileSync(join(__dirname, "../addon/background.js"), "utf8");
const normal = (id, title = "Song") => ({id, title, status: "ranked", beatmaps: [{mode: "osu"}]});

function sandbox({pages = [], library = [], saved = {}, downloads = [], statusCode, signedIn = true} = {}) {
  const calls = [];
  let progress, events, handle;
  const now = Date.now();
  const context = vm.createContext({
    AbortSignal, URLSearchParams, Date, setTimeout: fn => setImmediate(fn),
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
          set: async values => Object.assign(saved, structuredClone(values))
        }
      },
      webRequest: {onHeadersReceived: {addListener: fn => events = fn}},
      runtime: {
        id: "ranked-maps@osu-life-hacks",
        onMessage: {addListener: fn => handle = fn},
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
          if (statusCode) {
            events({url: options.url, statusCode, responseHeaders: [{name: "Retry-After", value: "1800"}]});
            throw Error("download rejected");
          }
          return 1;
        },
        cancel: async () => {}
      }
    }
  });
  vm.runInContext(source, context);
  return {context, saved, calls, now, start(amount = 1, skip = true) {
    return handle({action: "start", amount, skip});
  }, async finish() {
    for (let i = 0; i < 100 && progress?.running; i++) {
      await new Promise(resolve => setImmediate(resolve));
    }
    assert.equal(progress?.running, false);
    return progress;
  }};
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

test("rate limit honors Retry-After and prevents more site requests", async () => {
  const app = sandbox({pages: [{beatmapsets: [normal(7), normal(6)]}], statusCode: 429});
  await app.start(2);
  assert.match((await app.finish()).text, /osu! limited downloads/);
  assert.equal(app.saved.completed, undefined);
  assert.ok(app.saved.cooldown >= app.now + 1800_000);
  const count = app.calls.length;
  await app.start();
  await app.finish();
  assert.equal(app.calls.length, count);
});

test("expired session stops before search or a native call", async () => {
  const app = sandbox({signedIn: false});
  await app.start();
  assert.match((await app.finish()).text, /Sign in on osu.ppy.sh/);
  assert.equal(app.calls.length, 1);
});
