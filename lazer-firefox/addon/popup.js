"use strict";

const form = document.querySelector("#options");
const amount = document.querySelector("#amount");
const skip = document.querySelector("#skip");
const start = document.querySelector("#start");
const stop = document.querySelector("#stop");
const progress = document.querySelector("#progress");
const status = document.querySelector("#status");

function render(state) {
  start.disabled = amount.disabled = skip.disabled = state.running;
  stop.hidden = !state.running;
  progress.hidden = !state.total;
  if (state.total) {
    progress.max = state.total;
    progress.value = state.done;
  }
  status.textContent = state.text;
}

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (!Number.isSafeInteger(amount.valueAsNumber)) {
    status.textContent = "Enter a positive whole number of beatmapsets.";
    return;
  }
  start.disabled = true;
  try {
    await browser.runtime.sendMessage({action: "start", amount: amount.valueAsNumber, skip: skip.checked});
    render(await browser.runtime.sendMessage({action: "status"}));
  } catch {
    start.disabled = false;
    status.textContent = "Could not start. Close and reopen this panel.";
  }
});

stop.addEventListener("click", () => browser.runtime.sendMessage({action: "stop"}));
browser.runtime.onMessage.addListener(message => {
  if (message.action === "progress") render(message.state);
});

browser.storage.local.get("options").then(({options}) => {
  if (options) {
    amount.value = options.amount;
    skip.checked = options.skip;
  }
});
browser.runtime.sendMessage({action: "status"}).then(render);
