/**
 * Sample briefs for the Director landing hero. Clicking a chip fills the
 * composer with a complete production brief (parameters, characters, setting,
 * script or shot list) plus any reference images; it does not send.
 */

/** A reference image attached together with a sample brief. */
export interface DirectorChatSampleReference {
  /** `@label` in the prompt refers to this attachment. */
  label: string;
  mediaType: 'image';
  url: string;
}

/** One sample. Selecting it fills the composer (with references) without sending. */
export interface DirectorChatSample {
  id: string;
  /** Text on the chip. */
  chipLabel: string;
  /** The full brief placed in the composer. */
  prompt: string;
  /** Reference images attached with the brief (may be empty). */
  references: DirectorChatSampleReference[];
}

/**
 * Rotating composer placeholders (module-level so the typewriter hook keeps a
 * stable reference).
 */
export const DIRECTOR_CHATBOX_PLACEHOLDER_PHRASES: string[] = [
  'A music video for my new single...',
  'A 20-second launch ad for my app...',
  'A bedtime story about a brave little fox...',
  'A teaser for a heist movie set in Venice...',
  'My cat as the captain of a pirate ship...',
];

/** Static placeholder used while typing or recording. */
export const DIRECTOR_CHATBOX_PLACEHOLDER = 'What should we make?';

/** Composer length limit; the longest samples must fit. */
export const DIRECTOR_BRIEF_MAX_LENGTH = 10_000;

export const DIRECTOR_CHAT_SAMPLES: DirectorChatSample[] = [
  {
    id: 'prompt-1-anime-short-film',
    chipLabel: 'Anime short film',
    prompt: `PRODUCTION PARAMETERS
• Format: 16:9 (landscape, cinematic)
• Length: about 90 seconds
• Look: hand-drawn 2D anime, soft cel shading, warm film grain

CHARACTERS (only 2 — no other people or animals in any shot):
• Mio: Twelve-year-old lighthouse keeper's daughter. Short black hair cut straight at the jaw, oversized yellow raincoat two sizes too big, red rubber boots. Stubborn, talks to herself, never admits she is scared.
• Tan: An old brass diving helmet that walks on three thin mechanical legs. No face, only a round green porthole that glows brighter when it is happy. Slow, patient, gets stuck on stairs. Mio's only friend.

SETTING
• A lighthouse on a rock at the end of a long stone causeway. The sea covers the causeway twice a day. Inside: a spiral iron staircase, a paraffin lamp room at the top, a kitchen with one chair too many.

SCRIPT
Mio drags a crate of lamp oil up the causeway while the tide is already licking the stones. She is late and she knows it.
Mio (to herself): "It's fine. It's fine. It's completely fine."
Tan clatters down the causeway after her, three legs skidding on wet stone, carrying the wick trimmer she forgot.
Mio: "I did not forget it."
Tan's porthole glows once, politely.
They reach the door as the first wave breaks over the causeway behind them. Mio slams it shut and leans against it, breathing hard.
Inside the lamp room, the paraffin lamp is dead. The wick is burned down to nothing. Outside, fog is closing in and there is a fishing boat somewhere out there — she can hear its engine, thin and far away.
Mio: "Okay. New wick. We have a new wick."
She opens the wick tin. Empty. She looks at Tan. Tan looks at her, in the way a brass helmet with no face can look at someone.
Mio (very quietly): "Don't."
Tan sits down in the middle of the floor and lets its porthole glow — dim at first, then brighter, then brighter than it has ever glowed, until the whole lamp room is green and shaking with light.
Mio scrambles up onto the gallery rail, grabs the lens housing with both arms, and drags the great glass lens around by hand so that it swings Tan's light out over the water. The lens catches it. One green beam cuts the fog.
Mio (shouting at the sea, hair plastered flat with rain): "TURN. TURN, YOU IDIOTS."
The engine noise out in the fog changes pitch. The boat turns.
Mio keeps hauling the lens around, one turn, another, arms shaking, until her father's voice comes up the stairwell and the paraffin lamp finally catches with a soft thump.
Later. Grey dawn. The tide is out. Mio sits on the top step with a mug she is not drinking from. Tan is beside her, porthole dark, legs folded. It has not glowed since.
Mio: "You can stop any time now."
Nothing.
Mio (smaller): "Tan. You can stop any time."
She puts the mug down and presses her forehead against the cold brass. Far below, the sea goes out and out and out.
A pause long enough to hurt. Then, very faintly, the porthole glows once — no brighter than a candle — and stays lit.
Mio doesn't move. She just closes her eyes.
Mio: "...Okay."

FINAL SHOT
Wide, from far out at sea: the lighthouse on its rock at sunrise, one steady white beam sweeping, and one small green pinprick in the gallery window that turns with it.`,
    references: [],
  },
  {
    id: 'prompt-2-world-cup-ad',
    chipLabel: 'Football tournament ad',
    prompt: `Create a high-energy World Cup spot with broadcast-grade motion design — hard cuts on the beat, speed ramps, kinetic typography, stadium light flares. Football is the spine of the whole piece: build it around one ball moving between continents.`,
    references: [],
  },
  {
    id: 'prompt-3-viking-film-trailer',
    chipLabel: 'Viking trailer',
    prompt: `Create a film trailer about a Viking-era coastal village on the night it is raided. Requirements: spoken dialogue, heavy visual tension, dense detail, hard close-ups on hands and faces, constantly varying camera work, a cold open that grabs in the first two seconds, handheld shake for immersion, and a tight escalating cut rhythm. End on a cliffhanger — do not resolve it. Final card is the title "THE LONGSHIP".`,
    references: [],
  },
  {
    id: 'prompt-4-glasses-product-ad',
    chipLabel: 'Eyewear product ad',
    prompt: `A dense, effects-driven product ad for a pair of matte-black titanium eyeglasses branded "KOKO" — thin rims, straight temples, faint blue anti-glare sheen on the lenses. Studio seamless, rich editing, macro passes over the hinge and the lens edge.`,
    references: [],
  },
  {
    id: 'prompt-5-founder-story',
    chipLabel: 'Founder story',
    prompt: `I want a 1-minute video in a colourful needle-felted stop-motion style that explains what generative video is, how fast it went from a research demo to something anyone can use, what lqwart is, and where we sit in that landscape.

It should also tell my own story as a founder. We started lqwart because making a video used to mean a crew, a schedule and a budget, and we think the idea should be the only expensive part. Our mission is to put a full production crew behind one sentence.

The ending should reveal that I made this entire video just by chatting with the Director. Land the last beat quietly — no music swell, no logo slam. Let it be small and earned.`,
    references: [],
  },
  {
    id: 'prompt-6-robot-invasion-trailer',
    chipLabel: 'Giant robot trailer',
    prompt: `60-second trailer: a conventional army against a single giant biomechanical machine, fought across a bay-side downtown. The machine rises out of the shoreline, walks inland, steps through tanks and swats aircraft out of the sky. Nothing slows it down. It ends with the machine's hand closing over the camera, then a hard cut to black.

S01 — Rising from the bay (0:00–0:10)
Epic wide drone shot over the bay at first light, a colossal biomechanical figure standing up out of the water, dark iron plating threaded with pulsing bioluminescent veins and exposed cable-muscle, seawater and steam sheeting off the shoulders, suspension bridge in the mid-ground, downtown skyline behind, heavy overcast, IMAX scale, slow-motion water burst, photoreal VFX, 10 seconds

S02 — Bridge collapse (0:10–0:20)
Low-angle handheld 35mm, the colossus walking through the suspension bridge, deck steel buckling and main cables snapping under each footstep, a tank convoy on the deck scattering as one leg takes out the tower, concrete and cable raining into the water, soldiers running, dust and smoke, flat dawn light, photoreal destruction, cinematic, 10 seconds

S03 — Armour, crushed (0:20–0:28)
Waterfront boulevard, 50mm intercut with wide, a line of ten main battle tanks firing in unison into the colossus chest plate, shells detonating against armour with no effect at all, the machine looks down at them without hurrying, lifts one foot and puts it through three tanks at once, fireball and debris, the surviving tanks reversing and still firing uselessly, smoke filling the street, photoreal, cinematic, 8 seconds

S04 — Air assault (0:28–0:36)
85mm tracking shot, eight attack helicopters in tight formation cresting the hills and banking toward the colossus, missiles launching in sequence with smoke trails drawn across the skyline, the colossus raises a forearm and releases a bioluminescent energy pulse, three helicopters gone instantly, the rest scatter, two clip each other mid-air, one spirals into the bay trailing smoke, photoreal VFX, cinematic, 8 seconds

S05 — Jets swept from the sky (0:36–0:44)
Three fighter jets screaming low across the bay in full afterburner, pulling vertical and emptying their racks into the colossus, sixteen impacts across the torso in one rolling explosion, the smoke clears and it is still walking, one arm reaches out and catches a jet mid-flight in a closed fist with the engines still running, the other two break away hard, photoreal VFX, cinematic scale, 8 seconds

S06 — Nothing stops it (0:44–0:50)
24mm wide low angle, the colossus marching up the main downtown avenue, towers at shoulder height, every footstep cratering asphalt, a streetcar kicked aside, facades cracking where its shoulders brush them, fires and smoke throughout, sky full of smoke trails and falling wreckage, no military left on the street, unstoppable forward motion, dusk light through haze, photoreal destruction, cinematic, 6 seconds

S07 — It sees you (0:50–0:54)
Street-level POV looking straight up, the colossus stops and tilts its head down, enormous bioluminescent compound eyes fixing on the camera, the face filling the whole frame of sky, steam venting, ground trembling at low frequency, fire behind it, one beat of total silence, photoreal, cinematic dread, 4 seconds

S08 — The hand closes (0:54–0:59)
Street level looking up, an enormous biomechanical hand descending toward camera and filling the frame, iron-plated fingers with pulsing veins the scale of buildings, fingers spread wide then closing slowly around the viewpoint, the burning city visible between them, deliberate and unhurried, camera shaking slightly with the ground, photoreal extreme scale, cinematic, 5 seconds

S09 — Cut to black (0:59–1:00)
Pure black frame, instant hard cut, no fade, 1 second, silence`,
    references: [],
  },
  {
    id: 'prompt-7-branding-film',
    chipLabel: 'Brand film',
    prompt: `I want a 45s branding film for my startup.

Our logo is a simple green ring on black — keep the whole film in that palette and tone.

Key message: "There's a director in all of us."

Concept: ordinary people already directing, without calling it that — a kid blocking out a scene with toys on the carpet, someone filming their dog on a phone and asking for one more take, a barista sketching a music video on the back of a receipt. End on the logo, held quiet.`,
    references: [],
  },
];
