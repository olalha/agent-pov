#!/usr/bin/env node
// The agent-pov launcher (after `npm run build`; `npm link` puts it on your PATH): starts the server from the
// built JavaScript in dist/, prints the link with your access token and opens it in the browser (--no-open to
// skip). Every option: agent-pov --help
const [major] = process.versions.node.split('.').map(Number);
if (major < 24) {
  console.error(`agent-pov needs Node 24 or newer; this is Node ${process.versions.node}. Install it from https://nodejs.org and run agent-pov again.`);
  process.exit(1);
}
if (!process.argv.includes('--no-open') && !process.env.POV_OPEN) process.env.POV_OPEN = '1';
try {
  await import('../dist/server/main.js');
} catch (e) {
  // a checkout that was never built: say what to do instead of a stack trace
  if (e?.code === 'ERR_MODULE_NOT_FOUND' && String(e.message).includes('dist/server/main.js')) {
    console.error('agent-pov is not built here: run npm run build first, or npm start to run it from the source.');
    process.exit(1);
  }
  throw e;
}
