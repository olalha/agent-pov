// Which tracks a mood plays, and Auto's moods for a room and an hour (pure: music.ts and music-ui.ts use it).
export interface Track { id: string; title: string; artist: string; album: string; mood: string; file: string; duration: number; licence: string; source: string; page: string }
export const MOODS = ['auto', 'day', 'night', 'space', 'cosy', 'focus', 'cafe', 'synthwave', 'electro', 'dub', 'all'] as const;
export type Mood = typeof MOODS[number];

/** The tracks a mood plays: Auto follows the room (`auto`: its moods); too few for the mood: all of them. */
export function playlistFor(mood: Mood, auto: string[], tracks: Track[]): Track[] {
  const want = mood === 'all' ? null : mood === 'auto' ? auto : [mood];
  const list = want ? tracks.filter(t => want.includes(t.mood)) : tracks;
  return list.length >= (mood === 'auto' ? 2 : 1) ? list : tracks;
}

/** Auto's moods for a room and an hour: the station gets space music; elsewhere the light decides (the other genres play when chosen, or with All). */
export function autoMoods(scene: string, tod: string): string[] {
  if (scene === 'orbital') return ['space', 'synthwave', 'night'];
  return tod === 'day' || tod === 'dawn' ? ['day', 'cafe', 'focus'] : ['night', 'cosy', 'focus'];
}
