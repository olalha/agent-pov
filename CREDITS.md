# Credits

What agent-pov bundles besides its code, with each item's source and licence. Everything marked "own work" is under the project's MIT licence, like the code; the rest keeps its own terms: CC0 sounds and music, the fonts under the SIL Open Font License, and the ElevenLabs audio under ElevenLabs' terms ([below](#elevenlabs)).

## Sound

Every bundled sound is in `web/assets/audio/`: the effects and ambience beds are listed in `web/src/audio-manifest.json`, the music in `web/src/music.json` and the voices in `src/config/phrases.json`. They were made for this project (synthesised with Python and ffmpeg, or generated with ElevenLabs), or taken from the CC0 packs below, and level-matched: sound effects to about -16 LUFS max momentary loudness with a -1.5 dBFS sample-peak ceiling, ambience loops to -30 LUFS integrated (seamless loops). Music: see the Music section below.

Third-party sounds are by Kenney (www.kenney.nl), released under **CC0 1.0** (https://creativecommons.org/publicdomain/zero/1.0/). Credit is not required; we give it anyway.

| Pack | Source |
|---|---|
| Interface Sounds | https://kenney.nl/assets/interface-sounds |
| UI Audio | https://kenney.nl/assets/ui-audio |

Sounds and voices made with ElevenLabs: see [ElevenLabs](#elevenlabs) below.

### Sound effects and ambience (`web/assets/audio/`)

| File | Source | Licence | What it is |
|---|---|---|---|
| `sfx/type_tick_1.mp3` | UI Audio `switch12.ogg` | CC0 | trimmed, normalised, MP3 |
| `sfx/type_tick_2.mp3` | UI Audio `switch13.ogg` | CC0 | trimmed, normalised, MP3 |
| `sfx/type_tick_3.mp3` | UI Audio `switch14.ogg` | CC0 | trimmed, normalised, MP3 |
| `sfx/type_tick_4.mp3` | UI Audio `click4.ogg` | CC0 | trimmed, normalised, MP3 |
| `sfx/type_tick_5.mp3` | UI Audio `click5.ogg` | CC0 | trimmed, normalised, MP3 |
| `sfx/type_tick_7.mp3` | synthesised for this project | own work | key "thock": noise click + pitched body, 210 Hz |
| `sfx/click.mp3` | UI Audio `mouseclick1.ogg` + `mouserelease1.ogg` | CC0 | press and release combined (75 ms apart), normalised |
| `sfx/error.mp3` | Interface Sounds `error_006.ogg` | CC0 | trimmed, normalised, limited to -1 dBTP |
| `sfx/success.mp3` | Interface Sounds `confirmation_002.ogg` | CC0 | trimmed, normalised |
| `sfx/ping.mp3` | ElevenLabs sound effects, trimmed and loudness-normalised | ElevenLabs terms for generated audio | a short notification chime |
| `sfx/typing_run.mp3` | ElevenLabs sound effects, trimmed and loudness-normalised | ElevenLabs terms for generated audio | a seven-second run of fast laptop typing (loops while the screen types) |
| `sfx/game_blip.mp3` | ElevenLabs sound effects, loudness-normalised | ElevenLabs terms for generated audio | a tiny retro blip (a laptop game: snake eats, a brick breaks) |
| `sfx/game_bounce.mp3` | ElevenLabs sound effects, loudness-normalised | ElevenLabs terms for generated audio | a tiny retro bounce (a laptop game: the ball off the paddle) |
| `sfx/game_over.mp3` | ElevenLabs sound effects, loudness-normalised | ElevenLabs terms for generated audio | a short descending retro game-over jingle (a laptop game) |
| `sfx/game_win.mp3` | ElevenLabs sound effects, loudness-normalised | ElevenLabs terms for generated audio | a short rising retro win jingle (a laptop game) |
| `sfx/game_boom.mp3` | ElevenLabs sound effects, loudness-normalised | ElevenLabs terms for generated audio | a small soft retro explosion (a mine goes off in a laptop game) |
| `sfx/order_chime.mp3` | ElevenLabs sound effects, loudness-normalised | ElevenLabs terms for generated audio | a delivery app notification, two soft notes |
| `sfx/lighter.mp3` | ElevenLabs sound effects, trimmed and loudness-normalised | ElevenLabs terms for generated audio | cheap lighter flicked, flame |
| `sfx/exhale.mp3` | ElevenLabs sound effects, trimmed and loudness-normalised | ElevenLabs terms for generated audio | a tired exhale of smoke |
| `amb/room.mp3` | synthesised for this project | own work | room tone (low brown-noise rumble) + PC/desk fan air with blade wobble + faint 100 Hz motor hum |
| `amb/traffic.mp3` | synthesised for this project | own work | distant traffic: low bed plus wet-road passes panning across |
| `amb/fan.mp3` | synthesised for this project | own work | laptop fan layer: air rush + 2.7 kHz blade whine with slow drift (steady; spin-up is done with gain/playback rate) |
| `sfx/orbital_chime.mp3` | synthesised for this project | own work | incoming transmission: a radio squelch, three rising bell tones (A5, D6, G6), a softer two-note answer |
| `sfx/orbital_thunk.mp3` | synthesised for this project | own work | the hatch: a heavy low hit with a pitch drop, inharmonic metal ring, the latch clanking 0.2 s later; 3 dB limiting |
| `sfx/orbital_sunrise.mp3` | synthesised for this project | own work | orbital sunrise: an open A chord swelling in with a rising high shimmer |
| `sfx/orbital_squelch.mp3` | synthesised for this project | own work | the lasagne pouch valve: a small pop and a wet blurp |
| `sfx/orbital_velcro.mp3` | synthesised for this project | own work | velcro peeling: a dense crackle of tiny hook releases, band-passed |
| `sfx/orbital_beep.mp3` | synthesised for this project | own work | a panel beep: two short soft 1.48 kHz pips |
| `amb/orbital_hum.mp3` | synthesised for this project | own work | station air: a wall of ventilation fans (pink noise), structural rumble, faint 120/240/360 Hz hum, two beating blade tones |
| `amb/orbital_telemetry.mp3` | synthesised for this project | own work | faint radio hiss with sparse telemetry pips, relay clicks and two thermal creaks of the module |
| `sfx/closet_knock.mp3` | synthesised for this project | own work | three fists on a steel door (0, 0.26, 0.52 s): low thump, inharmonic plate ring, frame rattle, small concrete-room reflections |
| `sfx/closet_drip.mp3` | synthesised for this project | own work | the drip gag: a gurgle in the pipe while the drop swells, then a plink into a metal bucket at 2.7 s (timed to the skin's swell and fall) |
| `sfx/closet_plink.mp3` | synthesised for this project | own work | one ordinary drop into the bucket (for a player that sounds the skin's periodic drips) |
| `sfx/closet_fans.mp3` | synthesised for this project | own work | racks spin up: relay click, three fan whines sweeping up and settling, 100 Hz brownout buzz with the bulb's flutter |
| `sfx/closet_rat.mp3` | synthesised for this project | own work | scurry, sniffs, a trap snapping at 2.55 s, two squeaks, scurry off |
| `sfx/closet_steps.mp3` | synthesised for this project | own work | footsteps on the pavement above, heard through window glass (low-passed) |
| `amb/closet_hum.mp3` | synthesised for this project | own work | the racks: brown-noise rumble, fan air, three beating fan whines, 100/200/300 Hz mains hum, hard-disk seek ticks |
| `amb/closet_pipes.mp3` | synthesised for this project | own work | the basement: deep rumble, water moving in a pipe, distant water-hammer knocks, one groan, a car passing overhead |
| `sfx/afterhours_relay.mp3` | synthesised for this project | own work | a motion-sensor relay dropping the lights: a clack, a ballast thump, the 100 Hz hum cut short |
| `sfx/afterhours_flicker.mp3` | synthesised for this project | own work | fluorescent tubes stuttering on: four starter ticks, the tube's ping, the ballast buzz settling in |
| `sfx/afterhours_vacuum.mp3` | synthesised for this project | own work | a vacuum cleaner starting in the corridor: motor spin-up (90→610 Hz with harmonics) and airflow, low-passed as if through the door |
| `amb/afterhours_hvac.mp3` | synthesised for this project | own work | the office at night: HVAC air from the ceiling vents with a slow duct swell, a low building rumble, the fluorescent ballast buzz (100/200/300 Hz) and a faint 6.1 kHz whine |
| `sfx/glass_tap.mp3` | ElevenLabs sound effects | ElevenLabs terms for generated audio | two knuckle knocks on a thick window pane |
| `sfx/lift_ding.mp3` | ElevenLabs sound effects | ElevenLabs terms for generated audio | a lift arrival ding, doors sliding open |
| `sfx/pigeon_flutter.mp3` | ElevenLabs sound effects | ElevenLabs terms for generated audio | a pigeon landing on a metal ledge, a soft coo |
| `sfx/blinds_motor.mp3` | ElevenLabs sound effects | ElevenLabs terms for generated audio | a motorised roller blind whirring, starting and stopping |
| `sfx/helicopter_pass.mp3` | ElevenLabs sound effects | ElevenLabs terms for generated audio | a helicopter passing in the distance, heard through thick glass |
| `sfx/muffled_voice.mp3` | ElevenLabs sound effects | ElevenLabs terms for generated audio | a man on the phone behind a glass wall, muffled and indistinct |
| `sfx/espresso_hiss.mp3` | ElevenLabs sound effects | ElevenLabs terms for generated audio | an espresso machine's steam wand, a short burst |
| `amb/highrise.mp3` | synthesised for this project | own work | wind working at the glass 200 m up in slow gusts, a thin mullion whistle that comes and goes, air handling, a low slab hum |
| `amb/city_far.mp3` | synthesised for this project | own work | a city heard from the 54th floor through double glazing: a low traffic wash that swells and settles |
| `sfx/microwave_beep.mp3` | synthesised for this project | own work | a microwave finishing: 100/200/300 Hz transformer hum and fan noise, the hum cuts, three 2 kHz beeps |
| `sfx/huddle_ring.mp3` | synthesised for this project | own work | a chat app's call ringing: a soft two-note bloop (E5, B5, bell partials), three times |
| `sfx/robot_roll.mp3` | synthesised for this project | own work | a small delivery robot rolling past: a wobbling electric-motor whine, wheel rumble, a two-note happy chirp at the end |
| `sfx/gong.mp3` | ElevenLabs sound effects | ElevenLabs terms for generated audio | a large bronze gong struck once with a padded mallet in a big room, ringing out |
| `sfx/dog_sniff.mp3` | ElevenLabs sound effects | ElevenLabs terms for generated audio | a small dog sniffing up close, collar tags jingling, claws on concrete |
| `sfx/handbell.mp3` | ElevenLabs sound effects | ElevenLabs terms for generated audio | a small brass hand bell rung briskly across a big room |
| `sfx/bottle_pop.mp3` | ElevenLabs sound effects | ElevenLabs terms for generated audio | a bottle cap popped off, a soft fizz |
| `sfx/msg_send.mp3` | ElevenLabs sound effects (`eleven_text_to_sound_v2`), levelled to -24 LUFS | ElevenLabs terms for generated audio | a soft chat-app "message sent" swoosh ending in a bubble pop |
| `sfx/burp.mp3` | ElevenLabs sound effects (`eleven_text_to_sound_v2`), levelled for the room | ElevenLabs terms for generated audio | idle life any room can have |
| `sfx/lib/*.mp3` | ElevenLabs sound effects (`eleven_text_to_sound_v2`), levelled for the room | ElevenLabs terms for generated audio | more recordings of the app's sounds (a burp, a knock, a click…): each play picks one |
| `amb/lib/*.mp3` | ElevenLabs sound effects (`eleven_text_to_sound_v2`), looping beds | ElevenLabs terms for generated audio | more recordings of the rooms' beds (rain, a fan, a café): a page plays one of each |
| `silence.mp3` | generated for this project | own work | a short silent clip that unlocks the voice element on the first tap |

### The voices (`web/assets/audio/phrases/`)

| Files | Source | Licence | What it is |
|---|---|---|---|
| `oliver/*.mp3`, `juniper/*.mp3` | ElevenLabs text to speech, `eleven_v3` and `eleven_v4`, Voice Library voices Oliver and Juniper | ElevenLabs terms for generated audio | the Repertoire: the prepared lines in `src/config/phrases.json`, one take per line, voice and personality |

## ElevenLabs

The voices (`web/assets/audio/phrases/`) and many of the sound effects and ambience beds were generated with [ElevenLabs](https://elevenlabs.io): text to speech (Eleven v3 and v4) and sound effects. Every ElevenLabs file in this repository was generated on a paid ElevenLabs plan, which includes a commercial licence for its output; each one is marked "ElevenLabs" in the tables above. The voices Oliver and Juniper are from the ElevenLabs Voice Library.

These files are used under the [ElevenLabs Terms of Service](https://elevenlabs.io/terms). They are **not** covered by this repository's MIT licence: they may be used and redistributed as part of agent-pov, forks included, and no other licence to them is granted.

When agent-pov voices new lines live (Improv), it does so with the viewer's own ElevenLabs key and account, under that account's plan and terms.

## Code

agent-pov has no runtime dependencies on the server. The page is built with [three.js](https://threejs.org)
(MIT licence), installed from npm and bundled into the built page, and [Vite](https://vite.dev) (MIT, build
only: none of it ships). The built page carries three.js, so its licence is reproduced here:

```text
The MIT License

Copyright © 2010-2026 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## Images

| File | Source | Licence | What it is |
|---|---|---|---|
| `web/assets/thumbs/*.jpg` | rendered from each scene | own work | the scenes' thumbnails |
| `web/assets/env/skyscraper-*.png` | baked from the skyscraper scene (`web/tools/bake-env.ts`) | own work | the high-rise's sky and city reflections, one per time of day |
| `docs/images/*.png` | screenshots of the app | own work | the README's pictures |

## Fonts

The menu's fonts are bundled in `web/assets/fonts/` (no font is loaded from another site). Each is under the **SIL Open Font License 1.1**; its licence text, with the copyright line, sits beside it.

| File | Font | Copyright | Licence text |
|---|---|---|---|
| `PressStart2P-Regular.ttf` | Press Start 2P (CodeMan38) | 2012 The Press Start 2P Project Authors, Reserved Font Name "Press Start 2P" | `OFL-PressStart2P.txt` |
| `Silkscreen-Regular.ttf`, `Silkscreen-Bold.ttf` | Silkscreen (Jason Kottke) | 2001 The Silkscreen Project Authors | `OFL-Silkscreen.txt` |
| `Jersey10-Regular.ttf` | Jersey 10 (The Soft Type Project) | 2023 The Soft Type Project Authors | `OFL-Jersey10.txt` |
| `IBMPlexMono-Regular.ttf`, `IBMPlexMono-Medium.ttf` | IBM Plex Mono | 2017 IBM Corp., Reserved Font Name "Plex" | `OFL-IBMPlexMono.txt` |

## Music (`web/assets/audio/music/`)

Background tracks by **HoliznaCC0**, **Loyalty Freak Music**, **John Bartmann** and **James Gargette**, from the Free Music Archive and OpenGameArt, each released under **CC0 1.0 Universal** (checked on each track's own page). Credit is not required; the app gives it anyway (the music panel and Settings). Changes to every track: leading and trailing silence trimmed (or an excerpt cut from a long piece), EQ to sit behind the room (low cut below 60 Hz, -3 dB around 3 kHz, -4 dB high shelf above 6 kHz), a static gain to about -31 LUFS integrated, 2 s fades in and out, 96 kb/s stereo MP3.

| File | Title | Artist | Licence | Source | Attribution |
|---|---|---|---|---|---|
| `music/snow-drift.mp3` | Snow Drift | HoliznaCC0 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/holiznacc0/winter-lofi/snow-drift/) | "Snow Drift" by HoliznaCC0 (Free Music Archive), CC0 1.0 |
| `music/something-in-the-air.mp3` | Something In the Air | HoliznaCC0 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/holiznacc0/lo-fi-and-chill/something-in-the-air/) | "Something In the Air" by HoliznaCC0 (Free Music Archive), CC0 1.0 |
| `music/fire-place.mp3` | Fire Place | HoliznaCC0 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/holiznacc0/winter-lofi/fire-place/) | "Fire Place" by HoliznaCC0 (Free Music Archive), CC0 1.0 |
| `music/morning-coffee.mp3` | Morning Coffee | HoliznaCC0 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/holiznacc0/lo-fi-and-chill/morning-coffee/) | "Morning Coffee" by HoliznaCC0 (Free Music Archive), CC0 1.0 |
| `music/nowhere-to-be.mp3` | Nowhere To Be, Nothing To Do | HoliznaCC0 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/holiznacc0/city-slacker/nowhere-to-be-nothing-to-do/) | "Nowhere To Be, Nothing To Do" by HoliznaCC0 (Free Music Archive), CC0 1.0 |
| `music/bus-stop.mp3` | Bus Stop | HoliznaCC0 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/holiznacc0/city-slacker/bus-stop/) | "Bus Stop" by HoliznaCC0 (Free Music Archive), CC0 1.0 |
| `music/too-brief.mp3` | Too Brief A Time To Be Anything (excerpt) | HoliznaCC0 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/holiznacc0/space-sleep-meditation/too-brief-a-time-to-be-anything/) | "Too Brief A Time To Be Anything" by HoliznaCC0 (Free Music Archive), CC0 1.0 |
| `music/cosmic-waves.mp3` | Cosmic Waves (excerpt) | HoliznaCC0 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/holiznacc0/space-sleep-meditation/cosmic-waves/) | "Cosmic Waves" by HoliznaCC0 (Free Music Archive), CC0 1.0 |
| `music/2-hour-delay.mp3` | 2 Hour Delay | HoliznaCC0 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/holiznacc0/winter-lofi/2-hour-delay-1/) | "2 Hour Delay" by HoliznaCC0 (Free Music Archive), CC0 1.0 |
| `music/winter-blues.mp3` | Winter Blues | HoliznaCC0 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/holiznacc0/winter-lofi/winter-blues/) | "Winter Blues" by HoliznaCC0 (Free Music Archive), CC0 1.0 |
| `music/first-snow.mp3` | First Snow | HoliznaCC0 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/holiznacc0/winter-lofi/first-snowmp3/) | "First Snow" by HoliznaCC0 (Free Music Archive), CC0 1.0 |
| `music/chills.mp3` | Chills | HoliznaCC0 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/holiznacc0/sad-beats/chills/) | "Chills" by HoliznaCC0 (Free Music Archive), CC0 1.0 |
| `music/foggy-headed.mp3` | Foggy Headed | HoliznaCC0 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/holiznacc0/lo-fi-and-chill/foggy-headed/) | "Foggy Headed" by HoliznaCC0 (Free Music Archive), CC0 1.0 |
| `music/a-little-shade.mp3` | A Little Shade | HoliznaCC0 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/holiznacc0/lo-fi-and-chill/a-little-shade/) | "A Little Shade" by HoliznaCC0 (Free Music Archive), CC0 1.0 |
| `music/blue-skies.mp3` | Blue Skies | HoliznaCC0 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/holiznacc0/lazy-summer-lofi-1/blue-skiesmp3/) | "Blue Skies" by HoliznaCC0 (Free Music Archive), CC0 1.0 |
| `music/windows-down.mp3` | Windows Down | HoliznaCC0 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/holiznacc0/lazy-summer-lofi-1/windows-downmp3/) | "Windows Down" by HoliznaCC0 (Free Music Archive), CC0 1.0 |
| `music/poor-but-happy.mp3` | Poor, But Happy | HoliznaCC0 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/holiznacc0/busted-guitar-lofi-edit/poor-but-happy/) | "Poor, But Happy" by HoliznaCC0 (Free Music Archive), CC0 1.0 |
| `music/so-broke.mp3` | So Broke | HoliznaCC0 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/holiznacc0/busted-guitar-lofi-edit/so-broke/) | "So Broke" by HoliznaCC0 (Free Music Archive), CC0 1.0 |
| `music/unwind.mp3` | Unwind | HoliznaCC0 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/holiznacc0/kick-it-laid-back-hiphop/unwind/) | "Unwind" by HoliznaCC0 (Free Music Archive), CC0 1.0 |
| `music/love.mp3` | Love | HoliznaCC0 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/holiznacc0/only-in-the-milky-way-part-1/love-1/) | "Love" by HoliznaCC0 (Free Music Archive), CC0 1.0 |
| `music/meditation-6.mp3` | 20 Minute Meditation 6 (excerpt) | HoliznaCC0 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/holiznacc0/space-sleep-meditation/20-minute-meditation-6/) | "20 Minute Meditation 6" by HoliznaCC0 (Free Music Archive), CC0 1.0 |
| `music/monarch-of-the-street.mp3` | Monarch of the street | Loyalty Freak Music | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/Loyalty_Freak_Music/TO_CHILL_AND_STAY_AWAKE/Loyalty_Freak_Music_-_TO_CHILL_AND_STAY_AWAKE_-_07_Monarch_of_the_street/) | "Monarch of the street" by Loyalty Freak Music (Free Music Archive), CC0 1.0 |
| `music/one-cool-minute.mp3` | One Cool Minute | Loyalty Freak Music | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/Loyalty_Freak_Music/MINIMAL_AMBIENT_BOUNCE/Loyalty_Freak_Music_-_MINIMAL_AMBIENT_BOUNCE_-_02_One_Cool_Minute/) | "One Cool Minute" by Loyalty Freak Music (Free Music Archive), CC0 1.0 |
| `music/everyone-is-so-alive.mp3` | Everyone is so alive | Loyalty Freak Music | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/Loyalty_Freak_Music/ROBOT_DANCE_/Loyalty_Freak_Music_-_ROBOT_DANCE__-_01_Everyone_is_so_alive/) | "Everyone is so alive" by Loyalty Freak Music (Free Music Archive), CC0 1.0 |
| `music/high-technologic-beat-explosion.mp3` | High Technologic Beat Explosion | Loyalty Freak Music | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/Loyalty_Freak_Music/ROBOT_DANCE_/Loyalty_Freak_Music_-_ROBOT_DANCE__-_02_High_Technologic_Beat_Explosion/) | "High Technologic Beat Explosion" by Loyalty Freak Music (Free Music Archive), CC0 1.0 |
| `music/it-feels-good-to-be-alive-too.mp3` | It feels good to be alive too | Loyalty Freak Music | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/Loyalty_Freak_Music/ROBOT_DANCE_/Loyalty_Freak_Music_-_ROBOT_DANCE__-_04_It_feels_good_to_be_alive_too/) | "It feels good to be alive too" by Loyalty Freak Music (Free Music Archive), CC0 1.0 |
| `music/after-party.mp3` | After Party | Loyalty Freak Music | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/Loyalty_Freak_Music/ROBOT_DANCE_/Loyalty_Freak_Music_-_ROBOT_DANCE__-_03_After_Party/) | "After Party" by Loyalty Freak Music (Free Music Archive), CC0 1.0 |
| `music/night-life.mp3` | Night Life | HoliznaCC0 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/holiznacc0/waves-of-nostalgia-2/night-life/) | "Night Life" by HoliznaCC0 (Free Music Archive), CC0 1.0 |
| `music/street-lights-passing-by.mp3` | Street Lights Passing By | HoliznaCC0 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/holiznacc0/waves-of-nostalgia-2/street-lights-passing-by/) | "Street Lights Passing By" by HoliznaCC0 (Free Music Archive), CC0 1.0 |
| `music/city-in-the-rearview.mp3` | City In The Rearview | HoliznaCC0 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/holiznacc0/we-drove-all-night/city-in-the-rearview/) | "City In The Rearview" by HoliznaCC0 (Free Music Archive), CC0 1.0 |
| `music/busted-jazz-4.mp3` | 4 (jazz) | HoliznaCC0 | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/holiznacc0/busted-guitar-jazz/4-jazz/) | "4 (jazz)" by HoliznaCC0 (Free Music Archive), CC0 1.0 |
| `music/picnic-on-the-seine.mp3` | Picnic On The Seine | John Bartmann | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/John_Bartmann/picnic-on-the-seine-euro-vacation-sounds/picnic-on-the-seine/) | "Picnic On The Seine" by John Bartmann (Free Music Archive), CC0 1.0 |
| `music/nova-serenade.mp3` | Nova Serenade | John Bartmann | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/John_Bartmann/picnic-on-the-seine-euro-vacation-sounds/nova-serenade/) | "Nova Serenade" by John Bartmann (Free Music Archive), CC0 1.0 |
| `music/poetic-love-letter.mp3` | Poetic Love Letter | John Bartmann | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [Free Music Archive](https://freemusicarchive.org/music/John_Bartmann/softly-boldly-with-a-piano/poetic-love-letter/) | "Poetic Love Letter" by John Bartmann (Free Music Archive), CC0 1.0 |
| `music/access.mp3` | Access | James Gargette | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [OpenGameArt](https://opengameart.org/content/access) | "Access" by James Gargette (OpenGameArt), CC0 1.0 |
| `music/babello.mp3` | Babello (excerpt) | James Gargette | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [OpenGameArt](https://opengameart.org/content/babello) | "Babello" by James Gargette (OpenGameArt), CC0 1.0 |
| `music/endochde.mp3` | Endochde | James Gargette | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [OpenGameArt](https://opengameart.org/content/endochde) | "Endochde" by James Gargette (OpenGameArt), CC0 1.0 |
| `music/pyro.mp3` | Pyro | James Gargette | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | [OpenGameArt](https://opengameart.org/content/pyro) | "Pyro" by James Gargette (OpenGameArt), CC0 1.0 |
