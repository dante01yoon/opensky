const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { EventEmitter } = require("node:events");
const { setImmediate: tick } = require("node:timers/promises");

function loadCommand(t, Client, driver = {}, cursor, options = {}) {
  const ipcMain = new EventEmitter();
  ipcMain.handle = () => {};
  if (driver.gnome) t.after(() => ipcMain.emit("stop", {}));
  const display = {
    id: 1,
    bounds: { x: 0, y: 0, width: 1000, height: 800 },
    workArea: { x: 0, y: 0, width: 1000, height: 800 },
    scaleFactor: 1,
  };
  // Load the real command handler with no desktop, credentials, or provider.
  function stub(name, exports) {
    const id = require.resolve(name);
    const original = require.cache[id];
    require.cache[id] = { loaded: true, exports };
    t.after(() => {
      if (original) require.cache[id] = original;
      else delete require.cache[id];
    });
  }
  stub("electron", {
    ipcMain,
    app: {
      commandLine: { appendSwitch() {} },
      relaunch() {},
      exit() {},
      requestSingleInstanceLock: () => false,
      quit() {},
      on() {},
    },
    globalShortcut: { isRegistered: () => true, unregister() {} },
    screen: {
      getCursorScreenPoint: cursor,
      getPrimaryDisplay: () => display,
      getAllDisplays: () => [display],
      dipToScreenRect: (_, rect) => rect,
      dipToScreenPoint: (point) => point,
    },
    systemPreferences: { isTrustedAccessibilityClient: () => true },
  });
  stub("../app/updates", { Updates: class {} });
  stub("../app/native", driver);
  stub("../app/linux", { linux: () => driver });
  stub("../app/controls/platform", {
    platformAccess: () => options.access || { close() {} },
  });
  if (options.approve) {
    stub("../app/controls/review", {
      approve: options.approve,
      patchMatches: () => true,
      reviewing: () => false,
      reviewCount: () => 0,
    });
    stub("../app/controls/front", {
      frontApp: () => ({ id: "app.test", name: "Editor", pid: 42 }),
      frontWindow: () => ({ pid: 42 }),
      keepFront: () => ({ restore: async () => {}, stop() {} }),
      settledWindow: async () => ({ pid: 42 }),
    });
  }
  stub("../app/providers", {
    takeProviderEnvironment: () => ({}),
    availableKey: () => "chatgpt",
    readKey: () => "",
    modelSettings: () => ({}),
    slots: {},
  });
  stub("../app/codex", { Subscription: Client });
  const main = require.resolve("../app/main");
  // A real command must come from the bar's main frame.
  let settled;
  const ends = [];
  const webContents = {
    mainFrame: {},
    send(_channel, name, data) {
      if (name === "media")
        queueMicrotask(() =>
          ipcMain.emit(
            "result",
            { sender: webContents, senderFrame: webContents.mainFrame },
            data.id,
            "same",
          ),
        );
      if (name === "end") {
        ends.push(data);
        settled?.(data);
      }
    },
  };
  const fakeBar = {
    webContents,
    isDestroyed: () => false,
    isFocused: () => false,
    getBounds: () => ({ x: 0, y: 0, width: 400, height: 60 }),
  };
  compileFunction(
    fs.readFileSync(main, "utf8") +
      "\nbar=fakeBar;visibility={park(){},restore(){},review(){}};",
    ["require", "__dirname", "fakeBar"],
    { filename: main },
  )(createRequire(main), path.dirname(main), fakeBar);
  const [command] = ipcMain.listeners("command");
  const [next] = ipcMain.listeners("next");
  const submit = (event, input) =>
    command(
      { sender: webContents, senderFrame: webContents.mainFrame, ...event },
      input,
    );
  submit.next = (act) => {
    const done = Promise.withResolvers();
    settled = done.resolve;
    next({ sender: webContents }, act);
    return done.promise;
  };
  submit.ends = ends;
  submit.stop = () => ipcMain.emit("stop", {});
  return submit;
}

test("a late typed command failure cannot stop its replacement", async (t) => {
  const attempts = [];
  const errors = [];
  let restartOnAsk = false;
  class Client {
    constructor(_, callbacks) {
      this.interrupt = callbacks.cancel;
    }
    ask() {
      if (restartOnAsk) this.interrupt();
      const attempt = Promise.withResolvers();
      attempts.push(attempt);
      return attempt.promise;
    }
    fail(message) {
      errors.push(message);
    }
  }
  const command = loadCommand(t, Client);
  const first = command({}, "Describe this picture");
  await tick();
  const second = command({}, "Describe the other picture");
  await tick();
  assert.equal(attempts.length, 2);
  attempts[0].reject(Error("stale"));
  await first;
  assert.deepEqual(errors, []);
  attempts[1].reject(Error("current"));
  await second;
  assert.deepEqual(errors, ["current"]);

  // OpenAI Realtime interrupts synchronously at the start of ask().
  restartOnAsk = true;
  const third = command({}, "Describe the last picture");
  await tick();
  attempts[2].reject(Error("current after restart"));
  await third;
  assert.deepEqual(errors, ["current", "current after restart"]);
});

test("only a held Enter waits and takeover prevents dispatch", async (t) => {
  const attempts = [];
  class Client {
    constructor(_, callbacks) {
      this.interrupt = callbacks.cancel;
    }
    async ask(text) {
      attempts.push(text);
    }
  }
  let active = "first-window";
  let x = 0;
  let held = true;
  let change;
  const checks = [];
  const driver = {
    active: () => active,
    enterHeld: () => held,
    async waitForEnterRelease({ interrupted }) {
      checks.push(interrupted());
      change();
      const paused = interrupted();
      checks.push(paused);
      if (paused) throw Error("Paused · You took control");
    },
  };
  const command = loadCommand(t, Client, driver, () => ({ x, y: 0 }));
  change = () => (active = "replacement-window");
  await command({}, "Describe the first picture");
  assert.deepEqual(attempts, []);
  // Only Linux shares one pointer with the person, so only there a moving
  // mouse takes over.
  const shared = process.platform === "linux";
  change = () => (x += 80);
  await command({}, "Describe the second picture");
  assert.deepEqual(checks, [false, true, false, shared]);
  assert.equal(attempts.length, shared ? 0 : 1);
  attempts.length = 0;

  change = () => (held = false);
  await command({}, "Describe the third picture");
  // A button submit may have no foreground window as the bar blurs.
  active = null;
  await command({}, "Describe the fourth picture");
  assert.deepEqual(checks, [false, true, false, shared, false, false]);
  assert.deepEqual(attempts, [
    "Describe the third picture",
    "Describe the fourth picture",
  ]);
});

test("GNOME asks to share for workflow replay only", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "workflows-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "workflows.json");
  let requests = 0;
  const driver = {
    gnome: true,
    ready: () => true,
    async open() {
      requests++;
      throw Error("Sharing declined");
    },
  };
  const command = loadCommand(t, null, driver);
  const getPath = t.mock.fn(() => directory);
  require("electron").app.getPath = getPath;
  await command({}, 'save workflow demo ["scroll down"]');
  await command({}, "Please list workflows");
  await command({}, "delete workflow");
  assert.equal(requests, 0);
  assert.equal(getPath.mock.callCount(), 3);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), {
    demo: ["scroll down"],
  });

  await command({}, "Run workflow demo");
  assert.equal(requests, 1);
  assert.equal(getPath.mock.callCount(), 3);

  await command({}, "delete workflow demo");
  assert.equal(requests, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), {});
});

test("a different window or nested frame cannot submit a typed or browser command", async (t) => {
  const attempted = [];
  class Client {
    constructor(_, callbacks) {
      this.interrupt = callbacks.cancel;
    }
    async ask(text) {
      attempted.push(text);
    }
  }
  const command = loadCommand(t, Client);
  for (const event of [
    { sender: {} },
    { senderFrame: {} },
    { sender: null },
    { senderFrame: null },
  ]) {
    await command(event, "Describe the screen");
    await command(event, "browser type Search = test");
  }
  assert.deepEqual(attempted, []);
  await command({}, "Describe the second screen");
  assert.deepEqual(attempted, ["Describe the second screen"]);
});

test("carrying on keeps numbered commands local instead of asking an AI", async (t) => {
  const asked = [];
  const clicks = [];
  let pauseOnEnter = false;
  class Client {
    constructor(_, callbacks) {
      this.interrupt = callbacks.cancel;
      this.done = callbacks.done;
    }
    close() {}
    async ask(text) {
      asked.push(text);
      this.done("ok");
    }
  }
  const controls = [
    {
      id: "a",
      role: "button",
      name: "Save",
      x: 100,
      y: 50,
      width: 60,
      height: 30,
    },
    {
      id: "b",
      role: "button",
      name: "Send",
      x: 400,
      y: 50,
      width: 60,
      height: 30,
    },
  ];
  const access = {
    close() {},
    async run(method, target) {
      if (method === "snapshot") return { window: "local", controls };
      if (method === "matches") return true;
      clicks.push([method, target?.control?.id]);
      return true;
    },
  };
  const driver = {
    active: () => "editor",
    typing: () => false,
    enterHeld: () => pauseOnEnter,
    async waitForEnterRelease() {
      if (pauseOnEnter) throw Error("Paused · The target changed. Ask again.");
    },
    click(x, y) {
      clicks.push(["driver", x, y]);
    },
  };
  const proposals = [];
  const approve = async (proposal, _tr, { onEnd }) => {
    proposals.push(proposal);
    onEnd("cancel", "Click Send?");
    return false;
  };
  const command = loadCommand(t, Client, driver, () => ({ x: 0, y: 0 }), {
    access,
    approve,
  });
  t.after(() => command.stop());
  const noNumber = {
    kind: "note",
    text: "No matching number. Try “show numbers”.",
  };

  // Real path: badges visible -> click 2 -> approval declined -> carry on.
  await command({}, "show numbers");
  await command({}, "click 2");
  const declined = command.ends.at(-1);
  assert.equal(declined?.kind, "notice");
  assert.equal(declined?.notice?.right?.act, "carry");
  // The decline came from the approval for badge 2, not an earlier failure.
  assert.deepEqual(
    proposals.map((p) => p.item.number),
    [2],
  );
  assert.equal(declined.notice.id, "cancelled");
  assert.deepEqual(await command.next(declined.notice.right.act), noNumber);
  assert.deepEqual(clicks, []);
  assert.deepEqual(asked, []);

  // Inputs that only parse as numbered while badges are visible stay local
  // after badges are cleared before Retry or Carry on.
  for (const [input, act] of [
    ["click # 2", "carry"],
    ["click # 2", "retry"],
    ["click", "carry"],
    ["click the save button", "carry"],
  ]) {
    await command({}, "show numbers");
    pauseOnEnter = true;
    await command({}, input);
    pauseOnEnter = false;
    const paused = command.ends.at(-1);
    assert.equal(paused?.kind, "notice");
    assert.equal(paused?.notice?.right?.act, "carry");
    assert.deepEqual(await command.next(act), noNumber, `${input} (${act})`);
  }
  assert.deepEqual(clicks, []);
  assert.deepEqual(asked, []);

  for (const input of ["click number two", "点击编号 2", "click 99"]) {
    await command({}, input);
    assert.deepEqual(await command.next("carry"), noNumber, input);
  }
  assert.deepEqual(clicks, []);
  assert.deepEqual(asked, []);

  // Non-numbered requests without active badges still wrap on carry on.
  for (const input of ["Describe this picture", "click the save button"]) {
    asked.length = 0;
    await command({}, input);
    await command.next("carry");
    assert.deepEqual(asked, [
      input,
      "Carry on with this request. Part of it may already be done, so look at the screen first: " +
        input,
    ]);
  }
});
