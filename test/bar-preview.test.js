const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");

function loadBar() {
  const elements = new Map();
  const sent = [];
  let emit;
  function element(id, extra = {}) {
    const classes = new Set();
    return {
      id,
      value: "",
      placeholder: "",
      textContent: "",
      hidden: false,
      children: [],
      style: {},
      offsetHeight: 0,
      scrollHeight: 0,
      clientHeight: 0,
      scrollTop: 0,
      classList: {
        toggle(name, on) {
          if (on) classes.add(name);
          else classes.delete(name);
        },
        contains: (name) => classes.has(name),
      },
      setAttribute() {},
      focus() {},
      ...extra,
    };
  }
  const prompt = element("prompt", { placeholder: "Ask Opensky…" });
  elements.set("prompt", prompt);
  for (const id of [
    "answer",
    "go",
    "stop",
    "state",
    "identity",
    "response",
    "dismiss",
    "command",
    "settings",
    "back",
  ]) {
    elements.set(
      id,
      element(id, {
        hidden: ["identity", "response", "stop", "settings"].includes(id),
      }),
    );
  }
  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, element(id));
      return elements.get(id);
    },
    querySelector: () => element("main"),
    createElement: (tag) => element(tag, { muted: false }),
    onkeydown: null,
  };
  const stream = {
    getAudioTracks: () => [{ onended: null }],
    getTracks: () => [],
  };
  class AudioContext {
    constructor() {
      this.audioWorklet = { addModule: async () => {} };
      this.destination = {};
    }
    createMediaStreamSource() {
      return { connect: () => ({ connect: () => ({}) }) };
    }
    async resume() {}
  }
  class AudioWorkletNode {
    constructor() {
      this.port = {};
    }
  }
  const sandbox = {
    document,
    ResizeObserver: class {
      observe() {}
    },
    navigator: {
      mediaDevices: {
        getUserMedia: async () => stream,
        getDisplayMedia: async () => stream,
      },
    },
    AudioContext,
    AudioWorkletNode,
    sky: {
      send: (name, data) => sent.push([name, data]),
      invoke: async (name) =>
        name === "voice" ? { rate: 24000, capture: false } : {},
      on: (name, fn) => {
        if (name === "ui") emit = fn;
      },
    },
    prefs: { onboarded: true, wayland: false, provider: "chatgpt" },
    tr: (text) => text,
    displayModel() {},
    openSettings() {},
  };
  const source = fs.readFileSync(
    path.join(__dirname, "..", "app", "bar.js"),
    "utf8",
  );
  vm.runInNewContext(source, sandbox, { filename: "bar.js" });
  return {
    elements,
    sent,
    ui: (name, data) => emit(name, data),
    submit: () => elements.get("command").onsubmit({ preventDefault() {} }),
  };
}

test("spoken preview stays out of the input draft and submitting it ends voice", async () => {
  const { elements, sent, ui, submit } = loadBar();
  const input = elements.get("prompt");
  const go = elements.get("go");
  await submit();
  assert.equal(go.title, "End voice");
  await ui("partial", "open discord");
  assert.equal(input.value, "");
  assert.equal(input.placeholder, "open discord");
  assert.equal(go.title, "End voice");
  assert(!go.classList.contains("text"));
  await ui("partial", "open discord please");
  assert.equal(input.value, "");
  assert.equal(input.placeholder, "open discord please");
  await submit();
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], "stop");
});

test("a typed draft survives partial and final previews and submits as typed", async () => {
  const { elements, sent, ui, submit } = loadBar();
  const input = elements.get("prompt");
  await submit();
  input.value = "my draft";
  input.oninput?.();
  await ui("partial", "click save");
  await ui("partial", "click save now");
  assert.equal(input.value, "my draft");
  assert(elements.get("go").classList.contains("text"));
  await submit();
  assert.deepEqual(sent, [["command", "my draft"]]);
  assert.equal(input.placeholder, "Ask Opensky…");
});
