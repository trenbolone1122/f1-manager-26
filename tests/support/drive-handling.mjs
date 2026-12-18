import { createInput } from '../../js/drive/input.js';

// Send only key transitions, just as a keyboard would. All filtering and
// rate limiting belongs to the production input path, not the test driver.
export function keyboard() {
  const target = new EventTarget(), held = new Set();
  const input = createInput(target);
  function key(code, pressed = true) {
    if (held.has(code) === pressed) return;
    if (pressed) held.add(code);
    else held.delete(code);
    target.dispatchEvent(Object.assign(new Event(pressed ? 'keydown' : 'keyup', { cancelable: true }), { code }));
  }
  function blur() {
    held.clear();
    target.dispatchEvent(new Event('blur'));
  }
  return { input, key, blur };
}
