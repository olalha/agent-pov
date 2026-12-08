// Compiling a room's programs ahead without freezing the page.
//
// The graphics driver compiles and links a program on its own thread, but the page stops dead the moment it asks about
// a program the driver hasn't finished (its status, its uniforms: three asks on first use). Issue fifty programs at
// once and the first question waits for the whole queue: measured, single blocks of 5–50 s on a software GPU while a
// room was built, the menu frozen meanwhile. So the programs go one step at a time: a step that makes a new program is
// followed by a wait that never blocks (the driver says when it is done: KHR_parallel_shader_compile where the browser
// has it, a fence otherwise) before the next step is issued. The driver is never more than one program behind, the room
// on screen keeps being drawn in between, and asking about a finished program costs nothing. Pure: tested in
// web/tests/compile-steps.test.ts.

/** What a step needs to know: how many programs exist, and a non-blocking wait until the driver has finished them. */
export interface Compiler { programs(): number; settled(): Promise<void>; pause(): Promise<void> }

/**
 * Run the compile steps in order. After a step that made a new program, wait until the driver has finished it before
 * the next step; steps that made none (a material already compiled) run on, with a pause every `every` of them.
 */
export async function compileInSteps(steps: Array<() => void>, c: Compiler, every = 16): Promise<{ steps: number; waits: number }> {
  let waits = 0, run = 0;
  for (const step of steps) {
    const before = c.programs();
    step();
    if (c.programs() !== before) { waits++; run = 0; await c.settled(); }
    else if (++run >= every) { run = 0; await c.pause(); }
  }
  return { steps: steps.length, waits };
}

/** Wait, a task at a time, until `done()` says so (`done` must not block: a fence's status, a program's completion). */
export async function until(done: () => boolean, tick: () => Promise<void>, limit = 6000): Promise<boolean> {
  for (let k = 0; k < limit; k++) { if (done()) return true; await tick(); }
  return false;
}
