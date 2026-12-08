// The wake screen's one rule about input (pure: any EventTarget; tests use Node's).
/**
 * The gesture that wakes the dev wakes them, nothing more. The menu appears under the finger at once, and the tap's own
 * click (a phone fires it after the finger lifts, on whatever is there now) or a key's own release would choose an item
 * the viewer never saw. That one click is eaten: until the waking press or key is released, and a moment after.
 */
const C = { capture: true } as const;
export function eatWakeClick(e: Event, doc: EventTarget = document): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const eat = (c: Event) => { c.preventDefault(); c.stopImmediatePropagation(); done(); };
  const released = () => { clearTimeout(timer); timer = setTimeout(done, 700); };
  const done = () => {
    clearTimeout(timer);
    doc.removeEventListener('click', eat, C); doc.removeEventListener(up, released, C); doc.removeEventListener('pointercancel', released, C);
    doc.removeEventListener('pointerdown', next, C); doc.removeEventListener('keydown', next, C);
  };
  const next = (n: Event) => { if (n !== e) done(); }; // a new press is the viewer's own choice
  const up = e.type === 'keydown' ? 'keyup' : 'pointerup';
  doc.addEventListener('click', eat, C); doc.addEventListener(up, released, C); doc.addEventListener('pointercancel', released, C);
  doc.addEventListener('pointerdown', next, C); doc.addEventListener('keydown', next, C);
  timer = setTimeout(done, 5000); // never stuck: a press held longer than this is let go
}

