// Distances use the logical screen coordinates reported by the desktop.
const limits = { sensitive: 5, standard: 10, controller: 16 };
function pointerMode(value, platform = process.platform) {
  if (typeof value === "string" && Object.hasOwn(limits, value)) return value;
  return platform === "win32" ? "standard" : "sensitive";
}

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// While executing, always measure from the intended position. An accepted
// offset must never let the next step drift farther from its target.
function movedDuringAction(mode, expected, current) {
  return distance(expected, current) > limits[pointerMode(mode)];
}

// Start fresh for each model wait. Only Controller follows gradual drift.
// Compare before following, and cap both the per-sample and total allowance
// so a long event-loop stall or a series of small moves can't hide a takeover.
function watchMovement(mode) {
  const limit = Math.max(6, limits[pointerMode(mode)]);
  let origin, anchor, previous;
  return (point, now = performance.now()) => {
    if (!origin) {
      origin = anchor = point;
      previous = now;
      return false;
    }
    const offset = distance(anchor, point);
    if (offset > limit) return true;
    if (mode === "controller") {
      if (distance(origin, point) > 64) return true;
      // Allow up to 25 logical pixels per second of slow stick drift.
      const allowance = Math.min(150, Math.max(0, now - previous)) / 40;
      previous = now;
      const fraction = offset ? Math.min(1, allowance / offset) : 0;
      anchor = {
        x: anchor.x + (point.x - anchor.x) * fraction,
        y: anchor.y + (point.y - anchor.y) * fraction,
      };
    }
    return false;
  };
}

// Windows sends a click wherever the cursor is. Use the user's tolerance to
// decide whether to retry a drifting pointer, never to accept a nearby click.
//
// Electron reports cursor positions in DIP, which can be fractional on scaled
// displays (e.g. a 125% screen turns a 615 DIP target into 615.2 DIP once the
// pointer is placed on its physical pixel). Comparing DIP coordinates with
// === therefore fails on every scaled display. Compare in physical pixels,
// where the round trip is integral, and allow a one-pixel rounding allowance.
// The takeover test below still runs on DIP with the user's full tolerance.
function alignWindowsPointer(target, current, screen, move, mode, report) {
  const physical = screen.dipToScreenPoint(target);
  // atTarget compares where the pointer actually landed (physical pixels)
  // against where we asked it to go (the same physical pixels). Moving the
  // cursor to `physical` and reading it back must agree within rounding.
  const atTarget = (physicalPoint) =>
    Math.abs(physicalPoint.x - physical.x) <= 1 &&
    Math.abs(physicalPoint.y - physical.y) <= 1;
  if (atTarget(screen.dipToScreenPoint(current))) return;
  move(physical);
  const observed = screen.getCursorScreenPoint();
  if (atTarget(screen.dipToScreenPoint(observed))) return;
  if (mode && !movedDuringAction(mode, target, observed)) {
    move(physical);
    const settled = screen.getCursorScreenPoint();
    if (atTarget(screen.dipToScreenPoint(settled))) return;
  }
  const diagnostics = {
    target,
    current,
    physical,
    observed: screen.getCursorScreenPoint(),
    scale: screen.getPrimaryDisplay?.()?.scaleFactor,
  };
  report?.(diagnostics);
  throw Error("Paused · The pointer moved off target");
}

function* windowsKeys(held) {
  for (let vk = 8; vk < 223; vk++) {
    // VK_GAMEPAD_A through VK_GAMEPAD_RIGHT_THUMBSTICK_LEFT are controller
    // states. A separately mapped keyboard key still counts as typing.
    if (vk >= 0xc3 && vk <= 0xda) continue;
    if (held(vk) < 0) yield vk;
  }
}
function windowsTyping(held) {
  return !windowsKeys(held).next().done;
}

// Windows fires on key down. Only keys held at the first sample may
// remain down, and each loses its exception as soon as it's released.
async function waitForRelease(
  held,
  allowed,
  {
    signal,
    interrupted,
    delay = require("node:timers/promises").setTimeout,
    now = () => performance.now(),
  },
) {
  let remaining = new Set(allowed);
  const deadline = now() + 600;
  for (;;) {
    signal.throwIfAborted();
    const down = [...windowsKeys(held)];
    if (
      now() >= deadline ||
      interrupted() ||
      [1, 2, 4, 5, 6].some((button) => held(button) < 0) ||
      down.some((key) => !remaining.has(key))
    )
      throw Error("Paused · You took control");
    if (!down.length) return;
    remaining = new Set(down);
    await delay(12);
  }
}

function waitForApprovalRelease(held, options) {
  // Ctrl+Shift+Enter including the left and right modifier variants.
  return waitForRelease(held, [13, 16, 17, 0xa0, 0xa1, 0xa2, 0xa3], options);
}

function waitForEnterRelease(held, options) {
  return waitForRelease(held, [13], options);
}

module.exports = {
  pointerMode,
  movedDuringAction,
  watchMovement,
  alignWindowsPointer,
  windowsTyping,
  waitForApprovalRelease,
  waitForEnterRelease,
};
