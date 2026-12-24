const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  browserCommand,
  browserMessage,
  browserProposal,
} = require("../app/browser-commands");
const { question } = require("../app/controls/question");
const { translate } = require("../app/i18n");

test("browser commands keep the older app launcher and unrelated requests intact", () => {
  for (const phrase of [
    "open browser",
    "OpenSky, open browser!",
    "Open browser app",
    "open browser, please",
    "open my browser",
    "find Browser in the menu",
    "type browser type Search = hi",
  ])
    assert.equal(browserCommand(phrase), undefined);
  assert.deepEqual(
    browserCommand(
      "OpenSky, please open browser https://EXAMPLE.org/News?q=City",
    ),
    { action: "open", url: "https://example.org/News?q=City" },
  );
  assert.deepEqual(browserCommand("Browser click   Find  flights"), {
    action: "click",
    name: "Find flights",
  });
  assert.deepEqual(browserCommand("browser type Search = A = B  "), {
    action: "type",
    name: "Search",
    text: "A = B  ",
  });
  assert.deepEqual(browserCommand("close browser"), { action: "close" });
});

test("close browser accepts sentence endings and optional please", () => {
  for (const phrase of [
    "close browser.",
    "Close browser!",
    "close browser?",
    "close browser...",
    "close browser, please",
    "close browser please",
    "close browser, please!",
    "close browser。",
    "close browser！",
    "close browser？",
    "close browser！！",
    "close browser, please。",
    "Opensky, please close browser.",
    "close browser .",
    "close browser\n!",
    "close browser, please 。",
  ])
    assert.deepEqual(browserCommand(phrase), { action: "close" });
  for (const phrase of [
    "close browser now",
    "close browser now.",
    "close browser, plea\u017fe",
  ])
    assert.deepEqual(browserCommand(phrase), { action: "invalid" });
});

test("browser commands never run the general sentence cleanup", (t) => {
  // That cleanup is slow on long runs of punctuation, and field text can be
  // long. Load a fresh parser that sees a counting spoken().
  const commands = require("../app/commands");
  const calls = t.mock.method(commands, "spoken");
  const file = require.resolve("../app/browser-commands");
  delete require.cache[file];
  t.after(() => delete require.cache[file]);
  const fresh = require(file);
  const dots = ".".repeat(24000) + "x";
  assert.deepEqual(fresh.browserCommand("browser type Search = " + dots), {
    action: "invalid",
  });
  assert.deepEqual(fresh.browserCommand("close browser " + dots), {
    action: "invalid",
  });
  assert.deepEqual(fresh.browserCommand("close browser."), { action: "close" });
  assert.equal(calls.mock.callCount(), 0);
});

test("invalid browser requests never fall through or echo private details", () => {
  for (const input of [
    "open browser file:///test",
    "open browser http://example.org",
    "please open browser https://invalid@invalid.example",
    "browser click",
    "browser in Travel click Edit",
    "browser in Password > click Edit",
    "browser in  > click First",
    "browser in Travel > close browser",
    "browser in Travel > open browser https://example.org/",
    "browser in Travel > select Flight = ",
    "browser select Password = sample",
    "browser select Sort",
    "browser select Sort = a\nb",
    "browser select Sort = secret",
    "browser select Sort = " + "a ".repeat(52),
    "browser type",
    "browser type Password = private",
    "close browser now",
    "browser type Search =   ",
    "browser type PIN = a\u0000b",
    "browser type Search = " + "abc".repeat(1700),
  ])
    assert.deepEqual(browserCommand(input), { action: "invalid" });
  for (const code of ["toString", "private", "__proto__", null])
    assert.equal(browserMessage(code), browserMessage("refused"));
});

test("a scope is explicit and never changes the meaning of an old label or typed text", () => {
  assert.deepEqual(browserCommand("browser click Sign in now"), {
    action: "click",
    name: "Sign in now",
  });
  assert.deepEqual(browserCommand("Opensky, browser in May > click Edit"), {
    action: "click",
    name: "Edit",
    scope: "May",
  });
  assert.deepEqual(
    browserCommand("browser in Travel plans > type Notes = a > b = c  "),
    {
      action: "type",
      name: "Notes",
      text: "a > b = c  ",
      scope: "Travel plans",
    },
  );
  assert.deepEqual(browserCommand("Browser SELECT Sort = Most recent"), {
    action: "select",
    name: "Sort",
    text: "Most recent",
  });
});

test("a scoped review names the site and group even for a risky button or menu choice", () => {
  for (const locale of ["en", "ko", "zh-Hans", "zh-Hant"]) {
    const tr = (s, v) => translate(locale, s, v);
    for (const command of [
      "click Delete",
      "type City = Seoul",
      "select From = Seoul",
    ]) {
      const step = browserCommand("browser in Flights > " + command);
      const proposal = browserProposal({
        ...step,
        origin: "https://sample.invalid",
      });
      const result = question(proposal, tr, { voice: true });
      assert.equal(result.spoken, false);
      assert.ok(result.details.includes("https://sample.invalid"));
      assert.ok(result.details.includes("Flights"));
      assert.ok((result.title + result.details).includes(step.name));
      if (step.text) assert.ok(result.details.includes("Seoul"));
      if (locale !== "en") {
        assert.doesNotMatch(result.title, /Choose an option/);
        assert.doesNotMatch(result.details, /Inside /);
      }
    }
    if (locale !== "en")
      assert.notEqual(
        tr(browserMessage("unconfirmed")),
        browserMessage("unconfirmed"),
      );
  }
});

test("review shows hidden characters in browser labels, groups and option names", () => {
  const step = browserCommand("browser in AㅤB > select CㅤD = EㅤF");
  const proposal = browserProposal({
    ...step,
    origin: "https://sample.invalid",
  });
  const result = question(proposal, (s, v) => translate("en", s, v));
  assert.ok(result.title.includes("C[U+3164]D"));
  assert.ok(result.details.includes("A[U+3164]B"));
  assert.ok(result.details.includes("E[U+3164]F"));
});

test("browser questions identify the site, a replacement, and risky controls without voice consent", () => {
  const origin = "https://shop.example:8443";
  const proposal = browserProposal({
    origin,
    action: "type",
    name: "Search",
    text: "🍓\n\u202etest",
  });
  for (const locale of ["en", "ko", "zh-Hans", "zh-Hant"]) {
    const tr = (s, v) => translate(locale, s, v);
    const words = question(proposal, tr, { voice: true });
    assert.equal(words.spoken, false);
    assert.ok(words.title.includes("Search"));
    assert.ok(words.details.includes(origin));
    assert.match(words.details, /🍓↵\n\[U\+202E\]test/);
    if (locale !== "en") assert.doesNotMatch(words.title, /Replace text/);
    for (const name of ["Pay", "Delete", "Send", "Accept", "Find"]) {
      const q = browserProposal({
        origin,
        action: "click",
        name,
        role: "button",
        x: 500,
        y: 500,
      });
      const result = question(q, tr, { voice: true });
      assert.equal(result.spoken, false);
      assert.ok(result.details.includes(origin));
      assert.ok((result.title + result.details).includes(name));
    }
  }
});
