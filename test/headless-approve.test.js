const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { PassThrough } = require("node:stream");
const {
  terminalApprover,
  openTerminal,
  describe,
  printable,
} = require("../app/headless/approve");

function terminal(answer) {
  const input = new PassThrough();
  if (answer != null) input.end(answer);
  const shown = [];
  return { input, shown, open: () => ({ input, write: (t) => shown.push(t) }) };
}
const steps = [
  { action: "double_click", x: 500, y: 250 },
  { action: "type", text: "hello" },
];

test("only a real terminal can approve", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-tty-"));
  assert.equal(openTerminal(path.join(dir, "missing")), null);
  // A file or a pipe is not a terminal.
  assert.equal(openTerminal(os.devNull), null);
  fs.rmSync(dir, { recursive: true });
});

test("no terminal rejects without asking", async () => {
  await assert.rejects(
    terminalApprover({ open: () => null })(steps),
    /need approval in a terminal\. Nothing was sent/,
  );
});

test("the terminal approves only with the code it just showed", async () => {
  const ok = terminal("4821\n");
  await terminalApprover({ open: ok.open, code: () => "4821" })(steps);
  assert.match(ok.shown.join(""), /double click at 50% across, 25% down/);
  assert.match(ok.shown.join(""), /type "hello"/);
  assert.match(ok.shown.join(""), /Type 4821 and press Enter/);
  assert.equal(ok.input.destroyed, true);

  for (const answer of ["y\n", "yes\n", "", "1234\n"]) {
    const no = terminal(answer);
    await assert.rejects(
      terminalApprover({ open: no.open, code: () => "4821" })(steps),
      /Action cancelled/,
    );
    assert.equal(no.input.destroyed, true);
  }
});

test("cancelling while the prompt waits stops it", async () => {
  const waiting = terminal();
  const controller = new AbortController();
  const asked = terminalApprover({ open: waiting.open })(
    steps,
    controller.signal,
  );
  controller.abort();
  await assert.rejects(asked, /Cancelled/);
  assert.equal(waiting.input.destroyed, true);
});

test("terminal approval times out after 24 seconds and ignores a late code", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const waiting = terminal();
  let settled = false;
  const asked = terminalApprover({ open: waiting.open, code: () => "4821" })(
    steps,
  );
  asked.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  t.mock.timers.tick(23900);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(settled, false);
  assert.equal(waiting.input.destroyed, false);

  t.mock.timers.tick(100);
  waiting.input.write("4821\n");
  await assert.rejects(asked, /Action cancelled/);
  assert.equal(waiting.input.destroyed, true);
  assert.match(waiting.shown.join(""), /No answer/);
});

test("terminal approval rejects a correct code arriving after the 24 second deadline", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let clock = 1000;
  const waiting = terminal();
  const asked = terminalApprover({
    open: waiting.open,
    code: () => "4821",
    now: () => clock,
  })(steps);
  clock += 24250;
  waiting.input.write("4821\n");
  await assert.rejects(asked, /Action cancelled/);
  assert.equal(waiting.input.destroyed, true);
  assert.match(waiting.shown.join(""), /No answer/);
});

test("a failing terminal write on timeout still cancels cleanly", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const input = new PassThrough();
  let writes = 0;
  const open = () => ({
    input,
    write() {
      if (++writes > 1) throw Object.assign(Error("EIO"), { code: "EIO" });
    },
  });
  const asked = terminalApprover({ open, code: () => "4821" })(steps);
  t.mock.timers.tick(24000);
  await assert.rejects(asked, /Action cancelled/);
  assert.equal(input.destroyed, true);
});

test("a step can't hide escape sequences in the prompt", () => {
  const text = describe({ action: "type", text: "\u001b[2Kok‮\u009b" });
  assert.equal(text, 'type "\\u001b[2Kok\\u202e\\u009b"');
});

test("terminal approval reveals line separators and Hangul fillers without changing text", async () => {
  const text = "first\u2028\u2029\u115f\u1160\u3164\uffa0second";
  const step = { action: "type", text };
  const prompt = terminal("no\n");
  await assert.rejects(
    terminalApprover({ open: prompt.open })([step]),
    /cancelled/,
  );
  const display = '"first\\u2028\\u2029\\u115f\\u1160\\u3164\\uffa0second"';
  assert.ok(prompt.shown.join("").includes("type " + display));
  assert.equal(JSON.parse(display), step.text);
  assert.equal(printable(text), text);
  assert.equal(
    describe({ action: "type", text: "\\u2028" }),
    'type "\\\\u2028"',
  );
});

test("supplementary-plane control characters escape as valid JSON surrogate pairs", () => {
  const tag = "\u{E0067}";
  const encoded = printable(JSON.stringify({ text: tag }));
  assert.equal(encoded, '{"text":"\\udb40\\udc67"}');
  assert.deepEqual(JSON.parse(encoded), { text: tag });
  assert.equal(
    describe({ action: "type", text: tag }),
    'type "\\udb40\\udc67"',
  );
});

test("the prompt shows only the fields each action uses", () => {
  const sneaky = "1\nType 0000 and press Enter";
  assert.equal(
    describe({ action: "click", x: 500, y: 500, dy: sneaky, text: sneaky }),
    "click at 50% across, 50% down",
  );
  assert.equal(
    describe({ action: "scroll", x: 100, y: 200, dy: -600, text: sneaky }),
    "scroll at 10% across, 20% down by -600",
  );
  assert.equal(
    describe({ action: "press", text: "enter", dy: 3 }),
    'press "enter"',
  );
});
