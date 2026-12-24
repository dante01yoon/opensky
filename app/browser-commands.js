const { browserURL } = require("./browser");
const { withoutCommandPrefix } = require("./commands");
const { cost } = require("./controls/cost");
const { cleanName } = require("./controls/map");

// Reserve even incomplete commands locally. Neither a typo nor a missing
// window should send a page address or the contents of a field to a model.
function browserCommand(input) {
  const raw = withoutCommandPrefix(input.trimStart());
  const value = raw.trimEnd();
  if (/^open\s+browser(?:\s+app)?(?:,?\s+please)?[.!?]*$/i.test(value)) return;
  if (!/^(?:(?:open|close)\s+)?browser\b/i.test(value)) return;
  const invalid = { action: "invalid" };
  // Sentence endings as in withoutTrailingPunctuation, matched here so long
  // malformed text stays cheap.
  if (/^close\s+browser(?:,?\s+please)?\s*[。.!！?？؟۔।።]*$/i.test(value))
    return { action: "close" };
  const open = /^open\s+browser\s+(.+)$/iu.exec(value);
  if (open) {
    const url = browserURL(open[1]);
    return url ? { action: "open", url } : invalid;
  }
  // Only an explicit prefix scopes the search. Names such as “Sign in”
  // and replacement text containing “>” keep their literal meaning.
  const scoped = /^browser\s+in\s+([^>]+)>\s*(.+)$/isu.exec(raw);
  const context = scoped ? { scope: cleanName(scoped[1]) } : {};
  if (scoped && !context.scope) return invalid;
  const command = scoped ? scoped[2] : raw.replace(/^browser\s+/i, "");
  const click = /^click\s+(.+)$/iu.exec(command.trimEnd());
  if (click) {
    const name = cleanName(click[1]);
    return name ? { action: "click", name, ...context } : invalid;
  }
  const field = /^(type|select)\s+([^=]+)=(?: )?([\s\S]+)$/iu.exec(command);
  if (field) {
    const name = cleanName(field[2]);
    const action = field[1].toLowerCase();
    const text = action === "select" ? cleanName(field[3]) : field[3];
    if (name && text.trim() && text.length <= 5000 && !/[\0\r]/.test(text))
      return { action, name, text, ...context };
  }
  return invalid;
}

function browserProposal({
  action,
  name,
  scope,
  role,
  origin,
  signal,
  frame,
  x,
  y,
  w,
  h,
  text,
}) {
  const item = { name, role, w, h, scope };
  const step = action === "click" ? { action, x, y } : { action, text };
  return {
    step,
    item,
    app: { name: origin },
    kind: cost(step, { item }),
    hand: true,
    browser: true,
    signal,
    frame,
  };
}

const errors = {
  missing:
    "Open a site first. Type “open browser” followed by its https:// address.",
  ambiguous: "Keep one matching control in view and check its name.",
  changed: "The page changed. Check the control and try again.",
  unconfirmed:
    "Opensky couldn’t confirm the change. Check the page before continuing.",
  refused: "Check the browser command. Use one site and one visible control.",
  load: "Couldn’t open this page. Check the site’s final https:// address.",
  cancelled: "Cancelled",
};
function browserMessage(code) {
  return Object.hasOwn(errors, code) ? errors[code] : errors.refused;
}

module.exports = { browserCommand, browserProposal, browserMessage };
