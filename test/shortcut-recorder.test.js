const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");

// The real Settings script, with just enough of the bar around it to record
// a shortcut and show the main process's answer.
function loadSettings(platform, answer) {
  const node = (name, ...children) => ({
    name,
    children: children.flat().filter(Boolean),
    classList: { toggle() {}, remove() {} },
    append(...more) {
      this.children.push(...more);
    },
    replaceChildren(...more) {
      this.children = more;
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    focus() {},
  });
  const settings = node("settings");
  const text = (n) =>
    typeof n === "string" ? n : (n?.children || []).map(text).join(" ");
  const sandbox = {
    prefs: { platform, shortcutKeys: ["Ctrl", "Space"] },
    $: (id) => (id === "settings" ? settings : node(id)),
    panel: node("panel"),
    window: { addEventListener() {}, removeEventListener() {} },
    document: {},
    h: (name, _, ...children) => node(name, ...children),
    btn: (_, label) => node("button", label),
    round: () => node("button"),
    two: (...buttons) => node(".two", ...buttons),
    tip: (words) => node("p.tip", words),
    caps: (keys) => node(".caps", ...keys),
    tr: (words, values = {}) =>
      words.replace(/\{(\w+)\}/g, (_, name) => values[name]),
    sky: {
      invoke: (name, action) =>
        name === "shortcut" && action === "change"
          ? Promise.resolve(answer)
          : new Promise(() => {}),
    },
    fail() {},
  };
  const source = fs.readFileSync(
    path.join(__dirname, "../app/settings.js"),
    "utf8",
  );
  vm.runInNewContext(source, sandbox, { filename: "settings.js" });
  const press = (event) =>
    sandbox.onShortcutKey({
      preventDefault() {},
      stopPropagation() {},
      ...event,
    });
  return { press, shown: () => text(settings) };
}

test("a rejected shortcut names only keys this keyboard has", async () => {
  for (const platform of ["win32", "linux"]) {
    const { press, shown } = loadSettings(platform, {
      error: "unsuitable",
      keys: [],
    });
    await press({ code: "KeyK", metaKey: true });
    assert.match(shown(), /Use Ctrl or Alt with another key\./, platform);
    assert.doesNotMatch(shown(), /Option|Command/, platform);
  }
  const { press, shown } = loadSettings("darwin", {
    error: "unsuitable",
    keys: [],
  });
  await press({ code: "KeyK", shiftKey: true });
  assert.match(shown(), /Option or Command/);
});
