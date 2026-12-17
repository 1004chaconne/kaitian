const { spoken } = require("../commands");
const { hit } = require("./map");

const words =
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(
    " ",
  );
for (const tens of ["twenty", "thirty", "forty"]) {
  words.push(tens, ...words.slice(1, 10).map((one) => tens + " " + one));
}
const limit = 48;
const lifetime = 20000;

// Zero reserves malformed selections locally. Never guess a target or ask a
// model to interpret an expired number, an extra clause or a partial match.
function numberCommand(input, active = false) {
  const text = spoken(input);
  if (/^show (?:the )?numbers$/.test(text)) return "show";
  if (/^hide (?:the )?numbers$/.test(text)) return "hide";
  const match = /^click (?:number )?(.+)$/.exec(text);
  if (!match) return active && text === "click" ? 0 : undefined;
  const value = match[1].replaceAll("-", " ");
  const index = /^[1-9]\d?$/.test(value) ? Number(value) : words.indexOf(value);
  if (index > 0 && index <= limit) return index;
  if (
    active ||
    /^click (?:number\b|[+\-#]?\d|(?:fifty|sixty|seventy|eighty|ninety)\b)/.test(
      text,
    ) ||
    words.includes(value.split(" ")[0])
  )
    return 0;
}

// Anchor badges to the top left so the label stays readable. Only the
// badge positions (logical pixels) leave the main process.
function layout(items, { width, height }) {
  const points = [],
    targets = [];
  const ordered = items
    .slice()
    .sort((a, b) => a.top - b.top || a.left - b.left);
  for (const item of ordered) {
    if (hit(items, item.x, item.y) !== item) continue;
    const x = Math.max(
      18,
      Math.min(width - 18, Math.round((item.left * width) / 1000)),
    );
    const y = Math.max(
      16,
      Math.min(height - 16, Math.round((item.top * height) / 1000)),
    );
    if (points.some((p) => Math.abs(p.x - x) < 36 && Math.abs(p.y - y) < 32))
      continue;
    points.push({ x, y });
    targets.push(item);
    if (targets.length === limit) break;
  }
  return { points, targets };
}

class Numbers {
  constructor({ guard, size, show, hide, click, expire }) {
    Object.assign(this, { guard, size, show, hide, click, expire });
  }
  get active() {
    return !!this.targets;
  }
  clear(keepAccess = false) {
    if (!this.active) return;
    clearTimeout(this.timer);
    this.targets = null;
    this.hide();
    if (!keepAccess) this.guard.access.close();
  }
  async run(command) {
    const { guard } = this;
    if (command === "show") {
      this.clear();
      const { signal } = guard;
      const items = await guard.map();
      if (signal.aborted) return;
      const { points, targets } = layout(items, this.size());
      if (!targets.length)
        return "No supported controls found in the active window.";
      this.targets = targets;
      this.expires = Date.now() + lifetime;
      this.timer = setTimeout(() => {
        this.clear();
        this.expire?.();
      }, lifetime);
      this.show(points);
      return "Say or type “click 1” or “hide numbers”.";
    }
    const item =
      Number.isInteger(command) && Date.now() < this.expires
        ? this.targets?.[command - 1]
        : null;
    if (!item) {
      this.clear();
      return command === "hide"
        ? "Numbers hidden."
        : "No matching number. Try “show numbers”.";
    }
    // Consume the list before awaiting approval. The guard still needs the
    // original native references to check the exact control and window.
    this.clear(true);
    const { signal } = guard;
    await guard.select({ ...item, number: command });
    signal.throwIfAborted();
    await this.click({ action: "click", x: item.x, y: item.y });
    return "Done";
  }
}
module.exports = { Numbers, numberCommand };
