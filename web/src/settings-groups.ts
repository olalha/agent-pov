// The Settings panel's groups, in their order (watch.ts builds them; the docs and the server's messages name them
// as "Settings → <title>", and a test keeps every such name true). The status has no heading of its own.
export const GROUPS = {
  status: '',
  sound: 'Sound',
  dev: 'The dev',
  room: 'Room & picture',
  watching: 'Watching',
  narrator: 'Narrator & voice',
  access: 'Access',
  advanced: 'Advanced',
  setup: 'Setup checklist',
} as const;
