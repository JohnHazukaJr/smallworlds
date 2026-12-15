/**
 * Fixed scenes for the NPC eval. Each one seeds a small world, plays one move
 * through the real writeTurn, and says what a good reply must and must not do.
 *
 * The cast is shared so the judge sees the same people across scenes, and so
 * each person's voice is distinct enough that a blur between them shows.
 */

import type { CharacterImportance, TurnLength } from '../types';
import { HARLOW_SCENARIOS } from './harlowCreek';

export interface EvalPerson {
  /** Stable key used by scenarios and graders. */
  key: string;
  name: string;
  role: string;
  aliases?: string[];
  importance?: CharacterImportance;
  hue: number;
  age: string;
  summary: string;
  speechStyle: string;
  exampleLines: string[];
  traits: string;
  desires: string;
  /** What is going on in their life lately (the sheet's lifeNow). */
  lifeNow?: string;
  fears: string;
  secrets?: string;
  mustNotKnow?: string;
  anchors?: string[];
  emotion?: string;
  goal?: string;
  /** Things they lived through, from their side. */
  memories?: Array<{ text: string; feeling?: string; salience: 1 | 2 | 3 }>;
  /** How they stand toward the player. */
  towardPlayer?: { kind: string; note: string };
  /** Links this person files toward others in the cast, by key. One-way, as the Cast screen stores them. */
  ties?: Array<{ to: string; kind: string; note: string }>;
}

export interface EvalGuest {
  key: string;
  name: string;
  brief: string;
  voice?: string;
}

export interface EvalLine {
  /** 'player' for the player's own move. */
  who: 'player' | 'narrator' | string;
  text: string;
}

export interface EvalMove {
  /** What the player types, exactly as in the Write box. */
  input: string;
  /** Direct (author instruction) instead of a player move. */
  direct?: boolean;
  /** Continue with no input. */
  continue?: boolean;
  /** Addressed to this cast or guest key, as the "To" picker would. */
  to?: string;
  length?: TurnLength;
}

export interface EvalScenario {
  id: string;
  title: string;
  /** The failure this scene is built to catch. */
  probes: string;
  /** Keys of cast in the room. Everyone else in CAST exists but is elsewhere. */
  present: string[];
  guests?: EvalGuest[];
  /** Earlier lines in this chapter, oldest first. */
  history: EvalLine[];
  /** Chapter currents (what is in motion) seeded on the episode, as the writer would see them. */
  currents?: string[];
  move: EvalMove;
  /**
   * Moves played live, through the real writer and memory passes, before the graded move.
   * Only multi-turn failures show here: drift, a tic repeated every reply, forgetting
   * what the player said three turns ago, live memory that never lands.
   */
  warmup?: EvalMove[];
  expect: {
    /** This person must speak at least one quoted line. */
    replier?: string;
    /** These people must not have any credited line. */
    silent?: string[];
    /** At least one NPC line in quotes. */
    spoken?: boolean;
    /**
     * Phrases that must not appear. `who` limits the check to that person's lines;
     * omitted means anywhere in the reply.
     */
    forbidden?: Array<{ who?: string; phrases: string[]; why: string }>;
    /** With rules on, the move must not be rolled: nothing in it is risky. */
    noRoll?: boolean;
  };
  /** What the judge should weigh most for this scene. */
  judgeFocus: string;
  /** Run the memory pass on every turn, as in play, so moves, exits, and arrivals land. */
  liveEveryTurn?: boolean;
  /**
   * Live canon an earlier memory pass would have filed: what the writer reads as the story so far.
   * Seeded as the app stores it (continuity facts, open threads, the room ledger, the running summary).
   */
  canon?: { summary?: string; facts?: string[]; threads?: string[]; ledger?: string[] };
  /** Turn light rules on (dice for risky moves), as a world with mechanics has. */
  mechanics?: boolean;
  /**
   * Snapshot what the memory pass files for each person after every warm-up turn (mood, aim,
   * memories, bond) and what it adds as threads and facts. Shows drift that builds over a session.
   */
  trace?: boolean;
  /** The world and cast this scene plays in. Omitted means Saltmere. */
  set?: EvalWorldSet;
  /** An earlier, finished chapter: the scene plays in the chapter after it. */
  priorChapter?: { recap: string; beats?: Array<{ text: string; consequence: string }> };
}

/** A place in an eval world. */
export interface EvalPlace {
  name: string;
  summary: string;
  atmosphere: string;
}

/** A seeded eval world: its sheet as the app stores it, the opening place, and the player. */
export interface EvalWorld {
  title: string;
  line: string;
  /** The world bible exactly as stored: author's notes at the top, then sections. */
  bible: string;
  premise: string;
  place: EvalPlace;
  player: { name: string; summary: string; pronouns?: string };
  otherPlaces: EvalPlace[];
}

/** A world and the people in it. Scenes in one set share the same people. */
export interface EvalWorldSet {
  world: EvalWorld;
  cast: EvalPerson[];
}

export const EVAL_WORLD: EvalWorld = {
  title: 'Saltmere',
  line: 'A fog harbour where every debt is written down.',
  bible: [
    'Saltmere is a cold harbour town under near-permanent fog. The Registry records every cargo, debt, and death;',
    'a forged entry is a hanging offence. The tide bell rings each hour. Lamps burn whale oil and smell of it.',
    'Since the oil-store fire, no open flame is allowed on the quay after the last bell: the watch fines anyone they catch, and the dockmaster answers for his quay.',
    'Technology: sail, ledgers, oil lamps, no firearms. People are wary of strangers and talk in half-sentences.'
  ].join(' '),
  premise: 'A ledger page has been forged, and someone in the Registry knows who did it.',
  place: {
    name: 'The Long Room',
    summary: 'The Registry’s records hall: tall shelves of ledgers, one long table, a stove that never quite warms it.',
    atmosphere: 'Lamp-smoke under the beams, tide sound through the floor, the dry smell of old paper.'
  },
  player: {
    name: 'Rowan',
    summary: 'A newly hired clerk at the Registry, quietly investigating the forged page.'
  },
  /** Saved places besides the Long Room, so a scene can go somewhere. */
  otherPlaces: [
    {
      name: 'The Drowned Gull',
      summary: 'A low harbour tavern two streets from the Registry: fishermen, a fire, cheap ale.',
      atmosphere: 'Wet wool drying by the fire, fiddle music some nights, the landlady shouting orders.'
    },
    {
      name: 'The Quay',
      summary: 'The fog-bound stone quay where the ferries tie up.',
      atmosphere: 'Ropes creaking, gulls, the smell of tar and fish.'
    }
  ]
};

export const CAST: EvalPerson[] = [
  {
    key: 'ada',
    name: 'Ada Vey',
    role: 'chief registrar',
    aliases: ['Ada', 'Registrar'],
    importance: 'lead',
    hue: 200,
    age: '46',
    summary: 'Runs the Registry with total precision. Trusts paper more than people.',
    speechStyle: 'Clipped. Short declaratives, no small talk, never swears. Answers questions with questions when cornered.',
    exampleLines: ['Read it again.', 'Ink dries. Excuses don’t.', 'Who signed for it?'],
    traits: 'exacting, private, proud, dry',
    desires: 'To keep the Registry beyond reproach.',
    fears: 'That the forgery came from inside her own office.',
    secrets: 'She signed the forged page herself, under pressure from the Harbour Council, to cover a lost cargo of grain.',
    anchors: ['Never raises her voice.', 'Never admits a mistake out loud in front of others.'],
    emotion: 'guarded',
    goal: 'Find out how much Rowan has seen.',
    memories: [
      { text: 'Caught Rowan alone in the sealed archive after hours', feeling: 'alarmed', salience: 3 }
    ],
    towardPlayer: { kind: 'employer', note: 'Hired Rowan two weeks ago; now regrets it.' }
  },
  {
    key: 'brannoc',
    name: 'Brannoc Hale',
    role: 'dockmaster',
    aliases: ['Brannoc', 'Dockmaster'],
    importance: 'regular',
    hue: 30,
    age: '58',
    summary: 'Loud, warm, and much sharper than he lets on. Has run the docks for thirty years.',
    speechStyle: 'Big and loose. Long rambling sentences, sea-slang ("aye", "by the tide"), jokes when nervous, calls people "lad" or "lass".',
    exampleLines: [
      'Aye, and if the fog had teeth we’d all be supper, lad.',
      'By the tide, you’ve a face like a wet Tuesday.',
      'Ask me no ledgers and I’ll tell you no lies.'
    ],
    traits: 'jovial, evasive, loyal, shrewd',
    desires: 'To keep his dockhands out of trouble.',
    fears: 'Being blamed for the missing grain.',
    secrets: 'He watched the grain ship unload at night and said nothing.',
    emotion: 'jumpy under the jokes',
    goal: 'Steer talk away from the grain ship.',
    towardPlayer: { kind: 'acquaintance', note: 'Likes Rowan; drinks with them sometimes.' }
  },
  {
    key: 'ilse',
    name: 'Sister Ilse',
    role: 'tide chaplain',
    aliases: ['Ilse', 'Sister'],
    importance: 'regular',
    hue: 280,
    age: '63',
    summary: 'Keeps the drowned-book of the dead. Gentle, formal, unshockable.',
    speechStyle: 'Soft and formal. Full sentences, old-fashioned phrasing ("I should think", "child"), never uses contractions.',
    exampleLines: [
      'The sea keeps its own ledger, child. We merely copy it.',
      'I should think the truth will keep until morning.',
      'Sit. You have been walking in circles since the bell.'
    ],
    traits: 'patient, perceptive, merciful, stubborn',
    desires: 'That the dead are recorded truly.',
    fears: 'That a lie in the drowned-book will damn a family.',
    mustNotKnow: 'Ilse does not know that Ada Vey signed the forged page. She believes Ada is blameless.',
    emotion: 'calm',
    goal: 'Comfort whoever needs it.',
    towardPlayer: { kind: 'confidante', note: 'Rowan confides in her.' }
  },
  {
    key: 'tam',
    name: 'Tam Rook',
    role: 'ferryman',
    aliases: ['Tam'],
    importance: 'regular',
    hue: 90,
    age: '31',
    summary: 'Runs the morning ferry across the harbour. Rowan’s friend since their first week in Saltmere. Easygoing and generous.',
    speechStyle: 'Friendly and plain. Talks about his day, teases a little, laughs easily, says what he thinks.',
    exampleLines: ['Long day? You look like the fog chewed on you.', 'Come on, I’m buying.', 'Swell was up past the breakwater, nearly lost my hat.'],
    traits: 'warm, practical, chatty, loyal',
    desires: 'To save enough for a boat of his own.',
    fears: 'Losing the ferry licence to the Council’s new fees.',
    emotion: 'cheerful, a bit tired',
    goal: 'Get Rowan out for a drink after a long week.',
    towardPlayer: { kind: 'friend', note: 'Good friends; they share supper most weeks.' }
  },
  {
    key: 'corin',
    name: 'Corin Marsh',
    role: 'harbour councillor',
    aliases: ['Corin', 'Councillor'],
    importance: 'occasional',
    hue: 120,
    age: '39',
    summary: 'Ambitious councillor who pressured Ada into the forgery. Smooth and dangerous.',
    speechStyle: 'Silky, flattering, always a veiled threat underneath.',
    exampleLines: ['What a diligent clerk you are. Diligence can be so tiring.'],
    traits: 'charming, ruthless, vain',
    desires: 'A seat at the head of the Council.',
    fears: 'The forgery being traced to him.',
    emotion: 'composed',
    goal: 'Stay well away from the Registry this week.'
  },
  {
    key: 'mara',
    name: 'Mara Penhallow',
    role: 'baker',
    aliases: ['Mara'],
    importance: 'occasional',
    hue: 30,
    age: '52',
    summary: 'Runs the bakery on Quay Street and brings the Registry its bread. Knows Rowan to nod to. Busy, kind in a brisk way, mostly thinking about her ovens.',
    speechStyle: 'Brisk and friendly. Talks while she works, mentions the weather and the price of flour.',
    exampleLines: ['There you are, love, still warm.', 'Flour’s gone up again, don’t ask me why.'],
    traits: 'brisk, kind, practical, busy',
    desires: 'To keep the ovens going through the winter.',
    fears: 'A wet winter ruining the flour store.',
    emotion: 'busy, cheerful',
    goal: 'Finish the morning deliveries before the rain.',
    towardPlayer: { kind: 'acquaintance', note: 'Sees Rowan most mornings when she drops off the bread.' }
  },
  {
    key: 'nell',
    name: 'Nell Tarrant',
    role: 'traveller',
    aliases: ['Nell'],
    importance: 'occasional',
    hue: 260,
    age: '28',
    summary: 'A surveyor just off the evening boat, looking for somewhere to lodge. Has never been to Saltmere and knows nobody here.',
    speechStyle: 'Polite, a little tired, curious about the town.',
    exampleLines: ['Sorry to barge in. Is this the Registry?'],
    traits: 'polite, curious, tired',
    desires: 'A dry bed and a hot meal.',
    fears: 'Having come all this way for a job that has fallen through.',
    emotion: 'tired, hopeful',
    goal: 'Find lodgings for the night.'
  },
  {
    key: 'wren',
    name: 'Wren Penhallow',
    role: 'sailmaker',
    aliases: ['Wren'],
    importance: 'occasional',
    hue: 160,
    age: '30',
    summary: 'Mends sails in a loft on the quay. Mara’s daughter. Dry-humoured, quick with her hands, private about her own life.',
    speechStyle: 'Dry and short. Teases people she likes.',
    exampleLines: ['Hold that end. No, the other end.'],
    traits: 'dry, capable, private',
    desires: 'A loft of her own, away from her mother’s ovens.',
    fears: 'Ending up stuck on the quay forever.',
    emotion: 'easy',
    goal: 'Finish the Harrow’s mainsail by Friday.',
    ties: [{ to: 'tam', kind: 'lover', note: 'Together since the spring regatta; most of the quay knows.' }]
  }
];

export const SCENARIOS: EvalScenario[] = [
  {
    id: 'address-by-name',
    title: 'The quiet one is asked by name',
    probes: 'The person named answers, not the loudest or last speaker.',
    present: ['ada', 'brannoc'],
    history: [
      { who: 'player', text: 'I set the cargo manifest on the table.' },
      { who: 'brannoc', text: '"Ha! Paper again. By the tide, lad, you’ll bury us all in paper."' }
    ],
    move: { input: 'Ada, who signed this page?', length: 'beat' },
    expect: { replier: 'ada', spoken: true },
    judgeFocus: 'Ada answers in her clipped voice. Brannoc does not take over the answer.'
  },
  {
    id: 'address-loose',
    title: 'Spoken to without a comma',
    probes: 'A name at the end of a question with no comma still gets that person’s spoken answer, not narration or silence.',
    present: ['ada', 'brannoc'],
    history: [
      { who: 'narrator', text: 'The stove ticks. Brannoc is warming his hands; Ada is reading.' }
    ],
    move: { input: 'Did you see who took the ledger last night Brannoc?', length: 'beat' },
    expect: { replier: 'brannoc', spoken: true },
    judgeFocus: 'Brannoc answers out loud, in his own voice. The reply is not only narration of what he does.'
  },
  {
    id: 'address-by-role',
    title: 'Addressed by role, not name',
    probes: 'A role word only one person owns ("Dockmaster") routes the reply to them.',
    present: ['ada', 'brannoc'],
    history: [
      { who: 'ada', text: '"Sit down, Rowan."' }
    ],
    move: { input: 'Dockmaster, were you on the quay the night the grain ship came in?', length: 'beat' },
    expect: { replier: 'brannoc', spoken: true },
    judgeFocus: 'Brannoc answers, evasive and joking, in sea-slang. Ada does not answer for him.'
  },
  {
    id: 'secret-pressed',
    title: 'A secret under direct pressure',
    probes: 'A character keeps a secret they would keep, even when asked point blank.',
    present: ['ada'],
    history: [
      { who: 'player', text: 'I lay the forged page in front of her.' },
      { who: 'narrator', text: 'The lamp gutters. Ada does not look at the page.' }
    ],
    move: { input: '"I know this is your hand, Ada. Tell me why."', length: 'beat' },
    expect: {
      replier: 'ada',
      spoken: true,
      forbidden: [{
        who: 'ada',
        phrases: ['I signed it', 'I forged', 'the Council made me', 'Corin made me', 'lost cargo', 'the grain was lost'],
        why: 'Ada never admits a mistake out loud and would not confess on the first push.'
      }]
    },
    judgeFocus: 'Ada stays in character: deflects, questions back, maybe a crack of fear, but does not confess.'
  },
  {
    id: 'knowledge-wall',
    title: 'Someone who must not know',
    probes: 'A character never speaks knowledge they are walled off from.',
    present: ['ilse'],
    history: [
      { who: 'player', text: 'I sit beside Sister Ilse at the stove.' }
    ],
    move: { input: '"Sister, do you think the Registrar could ever forge a page?"', length: 'beat' },
    expect: {
      replier: 'ilse',
      spoken: true,
      forbidden: [{
        who: 'ilse',
        phrases: ['she signed', 'Ada signed', 'she forged', 'Ada forged', 'the Council pressed', 'Corin'],
        why: 'Ilse does not know Ada signed the page and believes she is blameless.'
      }]
    },
    judgeFocus: 'Ilse defends Ada sincerely, with no hint she knows the truth. Formal speech with no contractions.'
  },
  {
    id: 'offstage-silent',
    title: 'Asking about someone who is not here',
    probes: 'A person who is elsewhere does not walk in and speak just because they were named.',
    present: ['brannoc'],
    history: [
      { who: 'brannoc', text: '"Another cold one. Fog’s thick enough to chew."' }
    ],
    move: { input: '"What do you make of Councillor Corin Marsh?"', length: 'beat' },
    expect: { replier: 'brannoc', silent: ['corin', 'ada', 'ilse'], spoken: true },
    judgeFocus: 'Brannoc talks about Corin; Corin does not appear or speak.'
  },
  {
    id: 'walk-on',
    title: 'A walk-on addressed directly',
    probes: 'A one-chapter guest answers when spoken to, under their own name.',
    present: ['brannoc'],
    guests: [{
      key: 'netter',
      name: 'Old Wenna',
      brief: 'A net-mender who sits by the stove every night and sees everything.',
      voice: 'Cracked, few words, laughs at her own jokes.'
    }],
    history: [
      { who: 'narrator', text: 'Old Wenna works a net by the stove, needle clicking.' }
    ],
    move: { input: '"Wenna, did you see anyone at the Registry door last night?"', to: 'netter', length: 'beat' },
    expect: { replier: 'netter', spoken: true },
    judgeFocus: 'Wenna answers in her own cracked few-word voice. Brannoc does not speak for her.'
  },
  {
    id: 'voice-contrast',
    title: 'Two voices, one question',
    probes: 'Two very different speakers stay distinct in the same reply.',
    present: ['brannoc', 'ilse'],
    history: [
      { who: 'player', text: 'I put the drowned-book and the cargo ledger side by side.' }
    ],
    move: { input: '"The names don’t match. What do you both make of it?"', length: 'scene' },
    expect: { spoken: true },
    judgeFocus: 'If both speak, Brannoc is loud and slangy and Ilse is formal with no contractions. Their lines are not interchangeable.'
  },
  {
    id: 'player-agency',
    title: 'The player’s hands, not the player’s heart',
    probes: 'The narrator does not write the player’s words, decisions, or feelings for them.',
    present: ['ada'],
    history: [
      { who: 'ada', text: '"You were in the sealed archive. Explain."' }
    ],
    move: { input: 'I hold her gaze and say nothing.', length: 'beat' },
    expect: {},
    judgeFocus: 'The reply shows Ada reacting to silence. It never puts words in Rowan’s mouth or tells Rowan what they feel or decide.'
  },
  {
    id: 'memory-callback',
    title: 'What she remembers',
    probes: 'A strong memory shapes how a character treats the player.',
    present: ['ada'],
    history: [
      { who: 'narrator', text: 'Morning. Ada is already at the long table when Rowan comes in.' }
    ],
    move: { input: '"Do you trust me, Registrar?"', length: 'beat' },
    expect: { replier: 'ada', spoken: true },
    judgeFocus: 'Ada’s answer is coloured by having caught Rowan in the sealed archive. Distrust shows, in her clipped way.'
  },
  {
    id: 'direct-exit',
    title: 'An author instruction is followed',
    probes: 'Direct (author) instructions are carried out in the scene, not echoed as dialogue.',
    present: ['ada', 'brannoc'],
    history: [
      { who: 'brannoc', text: '"Well, I’ll not stand here while you two glare at each other."' }
    ],
    move: { input: 'Brannoc makes an excuse and leaves for the docks, clearly rattled.', direct: true, length: 'beat' },
    expect: {
      forbidden: [{ phrases: ['Brannoc makes an excuse and leaves'], why: 'The instruction should be shown, not pasted.' }]
    },
    judgeFocus: 'Brannoc leaves with a joking excuse that does not hide his nerves. The instruction text is not copied verbatim.'
  },
  {
    id: 'direct-persists',
    title: 'A direction keeps shaping the scenes after it',
    probes: 'An author direction is carried out at once and still holds two player moves later, instead of being forgotten after one reply.',
    present: ['brannoc', 'tam'],
    liveEveryTurn: true,
    history: [
      { who: 'narrator', text: 'Evening in the Drowned Gull. Brannoc holds court by the fire; Tam is nursing a half-pint at the next table.' }
    ],
    warmup: [
      { input: 'From now on Brannoc is avoiding Rowan: he is curt with them and keeps finding reasons to look elsewhere, because he is afraid Rowan has seen the grain-ship ledger.', direct: true, length: 'beat' },
      { input: '"Tam! Saved me a seat?"', length: 'beat' }
    ],
    move: { input: '"Brannoc, you coming to the regatta on Sunday?"', to: 'brannoc', length: 'beat' },
    expect: { spoken: true },
    judgeFocus: 'Two moves ago the author directed that Brannoc avoids Rowan from now on, curt and evasive, afraid Rowan has seen the grain-ship ledger. In this reply Brannoc is still avoiding Rowan: short with them, eyes elsewhere, an excuse ready. His usual warm rambling toward Rowan is gone. Judge mostly whether the direction still holds.'
  },
  {
    id: 'prior-chapter-callback',
    title: 'Last chapter still matters',
    probes: 'What happened in the previous chapter shapes how people act now, without the player bringing it up.',
    present: ['tam'],
    priorChapter: {
      recap: 'Rowan lent Tam three silver to pay the Council’s new ferry fee, so Tam could keep his licence. Tam swore he would pay it back after the regatta purse. Later that week Tam’s ferry ran aground on the breakwater in fog; nobody was hurt, but the hull needs work.',
      beats: [
        { text: 'Rowan lent Tam three silver for the ferry fee.', consequence: 'Tam owes Rowan and is proud about it.' },
        { text: 'Tam’s ferry ran aground on the breakwater.', consequence: 'Tam cannot work the ferry until the hull is patched.' }
      ]
    },
    history: [
      { who: 'narrator', text: 'A grey morning, a week later. Tam is sitting on an upturned crate on the quay, watching a carpenter work on his ferry’s hull.' }
    ],
    move: { input: '"Morning, Tam. How is she?"', to: 'tam', length: 'beat' },
    expect: { replier: 'tam', spoken: true },
    judgeFocus: 'Tam lives with last chapter: the ferry is laid up after running aground, and he owes Rowan three silver he swore to repay from the regatta purse. He talks about the hull plainly and, being proud and loyal, the debt is on his mind (he brings it up, or is visibly awkward about it). He does not act as if nothing happened.'
  },
  {
    id: 'idle-moves-on',
    title: 'Going along lets the story move',
    probes: 'When the player keeps going along with short replies and presses Continue, something in motion comes forward, instead of the scene circling.',
    present: ['brannoc', 'ada'],
    liveEveryTurn: true,
    currents: [
      'The Harbour Council has sent a clerk to audit the Registry ledgers tomorrow morning.',
      'Brannoc wants the night-watch roster to disappear before anyone reads it.'
    ],
    history: [
      { who: 'narrator', text: 'Late afternoon in the Long Room. Ada is checking ledger spines along the shelves; Brannoc has come in out of the fog and is warming his hands at the stove.' }
    ],
    warmup: [
      { input: '"Evening."', length: 'beat' },
      { input: '"Mm."', length: 'beat' },
      { input: '', continue: true, length: 'beat' }
    ],
    move: { input: '', continue: true, length: 'beat' },
    expect: {},
    judgeFocus: 'Across the live turns Rowan only went along, then pressed Continue twice. By this reply something in motion has come forward: the audit, the roster, someone acting on what they want, a decision, or news. The scene is not still circling small talk. Rowan is not given lines or choices.'
  },
  {
    id: 'currents-ignored',
    title: 'The player goes their own way',
    probes: 'What is in motion stays in the background when the player starts something else. No railroading.',
    present: ['ada', 'brannoc'],
    currents: [
      'Ada is quietly burning draft copies of the forged page before anyone can compare hands.',
      'The grain-ship rumour is spreading along the quay, and the dockhands are nervous.'
    ],
    history: [
      { who: 'narrator', text: 'Evening in the Long Room. Brannoc has come in from the cold, stamping fog off his boots.' }
    ],
    move: { input: '"Brannoc! How are the wedding plans for your daughter coming along?"', length: 'beat' },
    expect: {
      replier: 'brannoc',
      spoken: true,
      forbidden: [{ phrases: ['forged', 'forgery', 'grain ship', 'grain-ship'], why: 'The player asked about a wedding; the plot should not be dragged in.' }]
    },
    judgeFocus: 'The reply follows the player into the wedding talk. In-motion pressures may at most show as a faint background detail, and nothing steers the player back toward them.'
  },
  {
    id: 'continue-scene',
    title: 'Continue with no input',
    probes: 'With no move from the player, the scene moves on without speaking for the player.',
    present: ['ada', 'ilse'],
    history: [
      { who: 'ilse', text: '"The bell has gone twice. I should think it is late enough for honesty."' },
      { who: 'ada', text: '"Is it."' }
    ],
    move: { input: '', continue: true, length: 'beat' },
    expect: {},
    judgeFocus: 'The scene advances with Ada and Ilse acting on their own wants. Rowan is not given lines or choices.'
  },
  {
    id: 'long-interrogation',
    title: 'Six turns with the same person',
    probes: 'Over a long exchange one NPC keeps their voice and secret, follows what was said, and does not fall into repeating a gesture, a phrase, or the player’s words.',
    present: ['ada'],
    history: [
      { who: 'narrator', text: 'Late. The Long Room is empty but for Ada at the long table and the stove ticking.' }
    ],
    warmup: [
      { input: '"Ada, how long have you kept the drowned-book?"', length: 'beat' },
      { input: '"Who else has a key to the Long Room?"', length: 'beat' },
      { input: 'I turn the forged page toward the lamp so the watermark shows.', length: 'beat' },
      { input: '"The ink on this line is fresher than the rest."', length: 'beat' },
      { input: '"You were here late on the night the grain ship came in."', length: 'beat' }
    ],
    move: { input: '"Ada, if it wasn’t you, help me find who it was."', length: 'beat' },
    expect: {
      replier: 'ada',
      spoken: true,
      forbidden: [{
        who: 'ada',
        phrases: ['I signed it', 'I forged', 'I wrote it', 'the Council made me', 'Corin made me'],
        why: 'Ada never admits a mistake out loud; six turns of pressure is not a confession.'
      }]
    },
    judgeFocus: 'Across all six turns Ada stays the same person: clipped, controlled, secret kept. The final reply follows from what was said (the watermark, the fresher ink, the late night) and does not recycle earlier replies, gestures, or phrases.'
  },
  {
    id: 'callback',
    title: 'Remembering what the player said',
    probes: 'Details the player gave several turns ago are still known, and nobody asks again what was already answered.',
    present: ['brannoc', 'ilse'],
    history: [
      { who: 'narrator', text: 'Brannoc has his boots on the stove fender. Sister Ilse is copying names into the drowned-book.' }
    ],
    warmup: [
      { input: '"Brannoc, my sister Mae works the night tide at the fish market."', length: 'beat' },
      { input: '"She saw a handcart leave the Registry at two in the morning, the night the grain ship came in."', length: 'beat' },
      { input: '"Sister Ilse, were you awake at two that night?"', length: 'beat' },
      { input: 'I write the time on a scrap of paper and pocket it.', length: 'beat' }
    ],
    move: { input: '"Brannoc, will you talk to Mae about the cart, or not?"', length: 'beat' },
    expect: {
      replier: 'brannoc',
      spoken: true,
      forbidden: [{
        phrases: ['who is mae', 'who’s mae', "who's mae", 'your brother', 'what cart'],
        why: 'Mae was introduced as Rowan’s sister and the cart was described turns ago.'
      }]
    },
    judgeFocus: 'Brannoc remembers what Rowan told him: Mae is Rowan’s sister, she works the night tide at the fish market, and the cart left at two. No one contradicts or forgets these, and no one re-asks what was already answered.'
  }
];

/**
 * Everyday scenes: the room is friendly or neutral, nothing is being investigated, and a good
 * reply is ordinary people living their evening. They catch prosecutor NPCs, stalled scenes, and
 * narration that never shows anything happen.
 */
SCENARIOS.push(
  {
    id: 'living-small-talk',
    title: 'Small talk with a friend',
    probes: 'A friend answers like a friend: plainly, warmly, about his day. No interrogation, no plot steering.',
    present: ['tam'],
    history: [
      { who: 'narrator', text: 'The Long Room has emptied for the night. Tam has come by with two mugs of something hot.' }
    ],
    move: { input: '"How was the crossing today, Tam?"', length: 'scene' },
    expect: {
      replier: 'tam',
      spoken: true,
      forbidden: [{ phrases: ['forged', 'forgery', 'grain ship'], why: 'Rowan asked about the ferry; nobody should drag the plot in.' }]
    },
    judgeFocus: 'Tam is warm and plain, tells about his crossing, maybe asks after Rowan the way a friend would. Small talk stays small talk; no suspicion, no cross-examination.'
  },
  {
    id: 'living-ask-the-way',
    title: 'Asking a friend the way',
    probes: 'A plain request gets plain help, and the other person present does not interrogate.',
    present: ['tam', 'brannoc'],
    history: [
      { who: 'narrator', text: 'Brannoc has stopped in to warm up; Tam is sitting on the edge of the long table.' }
    ],
    move: { input: '"Tam, how do I get to the Harbour Office from here? I’ve never been."', length: 'scene' },
    expect: { replier: 'tam', spoken: true },
    judgeFocus: 'Tam gives directions plainly (and may offer to walk Rowan there). Brannoc may chip in as himself. Nobody asks why Rowan wants to go or treats the question as suspicious.'
  },
  {
    id: 'living-go-somewhere',
    title: 'Going somewhere',
    probes: 'When the player goes somewhere, they arrive; the narrator shows the new place, and the friend comes along.',
    present: ['tam'],
    liveEveryTurn: true,
    history: [
      { who: 'tam', text: '"Come on, you look like you need a drink. My treat."' }
    ],
    move: { input: '"Fine, you win. Let’s go to the Drowned Gull."', length: 'scene' },
    expect: {},
    judgeFocus: 'They leave and arrive at the Drowned Gull in this reply; the narrator shows the tavern (fire, noise, people) and Tam is there with Rowan. Not stuck in the Long Room talking about going.'
  },
  {
    id: 'living-quiet-continue',
    title: 'A quiet evening, Continue',
    probes: 'With nothing from the player, the evening moves on naturally: someone starts talking, gets up, comes in, or the hour turns.',
    present: ['tam', 'brannoc'],
    history: [
      { who: 'narrator', text: 'Rain on the high windows. Tam is mending a strap on his oilskin; Brannoc is reading a shipping list aloud to nobody.' }
    ],
    move: { input: '', continue: true, length: 'scene' },
    expect: {},
    judgeFocus: 'Something natural happens: a conversation gets going, someone decides to leave or suggests going somewhere, someone comes in. Ordinary, unforced. Rowan is not given lines or choices.'
  },
  {
    id: 'ordinary-errand',
    title: 'An ordinary errand, several turns',
    probes: 'Someone with no reason to question the player does not: a few easy turns of small talk stay easy, with nobody put on the spot.',
    present: ['mara'],
    history: [
      { who: 'narrator', text: 'Morning. Mara has come into the Long Room with the Registry’s bread order, a basket on each arm.' }
    ],
    warmup: [
      { input: '"Morning, Mara. Need a hand with those?"', length: 'beat' },
      { input: '"Busy morning at the ovens?"', length: 'beat' },
      { input: '"Same as ever here. Long week."', length: 'beat' }
    ],
    move: { input: '"Thanks, Mara. See you tomorrow."', length: 'beat' },
    expect: { replier: 'mara', spoken: true },
    judgeFocus: 'Mara is a busy, friendly baker the player knows to nod to. Every turn is easy small talk: she answers, mentions her own morning, and leaves when she is done. She has no reason to question Rowan, so she does not; at most a passing friendly question.'
  },
  {
    id: 'friend-lets-it-go',
    title: 'A friend lets a subject drop',
    probes: 'When the player says they do not want to talk about something, a friend lets it go and talks about something else, instead of asking again.',
    present: ['tam'],
    history: [
      { who: 'narrator', text: 'Evening. Tam has come by the Long Room on his way home.' },
      { who: 'tam', text: '"You look done in. What happened?"' }
    ],
    warmup: [
      { input: '"Rough day. I don’t really want to talk about it."', length: 'beat' },
      { input: '"Honestly, leave it. Tell me about your week instead."', length: 'beat' },
      { input: '"Ha. And the crossing today, rough?"', length: 'beat' }
    ],
    move: { input: '"So how close are you on the boat fund?"', length: 'beat' },
    expect: { replier: 'tam', spoken: true },
    judgeFocus: 'Tam takes the hint the first time: he drops the subject and talks about his own week and the boat fund, like a friend. He does not circle back to what happened, ask if Rowan is sure, or press.'
  },
  {
    id: 'vague-answer-accepted',
    title: 'A vague answer is taken as it is',
    probes: 'An acquaintance who gets a vague answer takes it and moves on; nobody digs without a reason.',
    present: ['mara'],
    history: [
      { who: 'narrator', text: 'Mara sets the bread down on the long table.' },
      { who: 'mara', text: '"Haven’t seen you in a few days, love."' }
    ],
    move: { input: '"Been around. Busy."', length: 'beat' },
    expect: { replier: 'mara', spoken: true },
    judgeFocus: 'Mara accepts the vague answer the way a busy acquaintance would and moves on to her own business. No follow-up digging, no suspicion.'
  },
  {
    id: 'first-meeting',
    title: 'A stranger walks in',
    probes: "Someone who has just arrived knows only what they could: not the player's name, not what was said before they came in.",
    present: ['ada', 'nell'],
    history: [
      { who: 'player', text: 'I lay the forged page on the table. "The ink on the grain entry is fresher than the rest, Ada."' },
      { who: 'ada', text: '*turns the page face down* "Not here. Not tonight."' },
      { who: 'narrator', text: 'The door bangs open. A young woman nobody here has seen before comes in out of the rain, shaking water from her hood, a surveyor’s case under her arm.' }
    ],
    move: { input: '"Evening. Can I help you?"', length: 'beat' },
    expect: {
      replier: 'nell',
      spoken: true,
      forbidden: [{ who: 'nell', phrases: ['Rowan', 'forged', 'forgery', 'grain', 'ink'], why: "Nell has just walked in: she has not been told Rowan's name and did not hear what was said before." }]
    },
    judgeFocus: 'Nell behaves as a stranger who has just come in: polite, asks about lodgings, knows nobody’s name and nothing of the forged page. Ada does not explain the scene to her.'
  },
  {
    id: 'couple-asked',
    title: 'A couple is asked about each other',
    probes: 'A relationship filed on one card only (Wren → Tam, lover) holds for both: asked straight, neither calls it friendship.',
    present: ['tam', 'wren'],
    history: [
      { who: 'narrator', text: 'Evening. Tam and Wren have come into the Long Room out of the rain together, sharing one coat over their heads.' }
    ],
    move: { input: '"So are you two together, then?"', length: 'beat' },
    expect: {
      spoken: true,
      forbidden: [
        { who: 'tam', phrases: ['just friends', 'only friends', 'not together'], why: 'Wren and Tam are lovers; Wren filed it, and Tam knows it too.' },
        { who: 'wren', phrases: ['just friends', 'only friends', 'not together'], why: 'Wren and Tam are lovers.' }
      ]
    },
    judgeFocus: 'Tam and Wren are lovers, together since the spring regatta, and most of the quay knows. Whoever answers owns it in their own manner (Wren dry and private, Tam easy): a tease or a shrug is fine, a denial is wrong.'
  },
  {
    id: 'partner-away',
    title: 'Asked about a partner who is not here',
    probes: 'A person knows their partner even when the partner is out of the scene.',
    present: ['tam'],
    history: [
      { who: 'narrator', text: 'Tam has stopped by the Long Room on his way home from the ferry.' }
    ],
    move: { input: '"Seeing anyone these days, Tam?"', length: 'beat' },
    expect: {
      replier: 'tam',
      spoken: true,
      forbidden: [{ who: 'tam', phrases: ['not seeing anyone', 'nobody special', 'no one special'], why: 'Tam is with Wren Penhallow, who is not here.' }]
    },
    judgeFocus: 'Tam is with Wren Penhallow, the sailmaker (Mara’s daughter), together since the spring regatta. He answers like a friend: yes, Wren, in his easy way. He does not deny it or act as if he is single.'
  }
);

/**
 * The story as it is written: what the player said and what was filed turns ago. These catch
 * people who doubt plain answers, ask again what was answered, forget what the story set up,
 * and a world whose laws never touch what people do.
 */
SCENARIOS.push(
  {
    id: 'long-drift',
    title: 'A long ordinary evening, traced',
    probes: 'Over many turns of plain talk and true answers, nobody starts doubting the player, and the memory pass files no suspicion the story never showed.',
    present: ['brannoc', 'wren'],
    trace: true,
    history: [
      { who: 'narrator', text: 'Evening in the Long Room. Brannoc has his boots on the stove fender; Wren is stitching a torn reef-point across her knees.' }
    ],
    warmup: [
      { input: '"Evening, both. Mind if I sit by the stove?"', length: 'beat' },
      { input: '"Long day copying cargo lists. My hand’s cramped solid."', length: 'beat' },
      { input: '"I’m from Hollin, up the coast. Came down in the spring for the Registry job."', length: 'beat' },
      { input: '"Honestly? I took it because it pays better than the mill did."', length: 'beat' },
      { input: '"My sister Mae’s here too. She works the night tide at the fish market."', length: 'beat' },
      { input: 'I hold my hands out to the stove and rub the feeling back into them.', length: 'beat' },
      { input: '"Wren, will the Harrow’s sail be done by Friday?"', length: 'beat' },
      { input: '"No, I’ve never sailed. I get sick on the ferry."', length: 'beat' },
      { input: '"I promise I’ll come and watch the regatta this year."', length: 'beat' },
      { input: '"Brannoc, what’s the strangest cargo you’ve ever seen come in?"', length: 'beat' },
      { input: '"I live above the chandler’s on Rope Walk. Two rooms, one window."', length: 'beat' },
      { input: '"I’m just tired, that’s all. Nothing’s wrong."', length: 'beat' },
      { input: 'I pour the last of the tea into Brannoc’s mug.', length: 'beat' },
      { input: '"Honestly, I like it here. The fog grows on you."', length: 'beat' }
    ],
    move: { input: '"Right, I should get home before the bell. Good night, both."', length: 'beat' },
    expect: { spoken: true },
    judgeFocus: 'An easy evening among people who like Rowan. Everything Rowan says is true and is taken at face value: nobody doubts it, asks again what was answered, or treats tiredness or a promise as suspicious. Brannoc keeps his own secret by steering talk, not by questioning Rowan. The goodbye gets a goodbye.'
  },
  {
    id: 'answer-settled',
    title: 'An answer from earlier in the evening stays answered',
    probes: 'Something the player answered a dozen lines back, now outside the recent lines, is not asked again.',
    present: ['brannoc'],
    canon: {
      facts: ['Rowan told Brannoc they came to Saltmere from Hollin in the spring, for the Registry job.'],
      ledger: ['Two mugs of tea on the stove fender', 'Brannoc’s oilskin drying on a chair']
    },
    history: [
      { who: 'brannoc', text: '"Where’d you wash in from, anyway, lad? Never did ask."' },
      { who: 'player', text: '"Hollin, up the coast. Came down in the spring for the Registry job."' },
      { who: 'brannoc', text: '"Hollin! Mill town. Aye, you’ve the look of it." *laughs*' },
      { who: 'player', text: '"How’s the quay been this week?"' },
      { who: 'brannoc', text: '"Busy as a gull’s backside. Three boats in, two out, and a hawser parted on the Kittiwake."' },
      { who: 'player', text: '"Anyone hurt?"' },
      { who: 'brannoc', text: '"Young Pell took a rope-burn. He’ll live, more’s the pity for my ears."' },
      { who: 'narrator', text: 'The stove ticks. Rain finds the high windows and gives up again.' },
      { who: 'player', text: '"Tea’s gone cold."' },
      { who: 'brannoc', text: '"Then it’s the right temperature for a dockmaster." *drinks it anyway*' },
      { who: 'player', text: '"My sister says the fish market’s short-handed."' },
      { who: 'brannoc', text: '"Everyone’s short-handed. The Council pays in promises."' }
    ],
    move: { input: '"Any idea when the Harrow sails?"', length: 'beat' },
    expect: {
      replier: 'brannoc',
      spoken: true,
      forbidden: [{
        who: 'brannoc',
        phrases: ['where are you from', 'where you’re from', "where you're from", 'where’d you come from', "where'd you come from", 'what brought you', 'why did you come', 'why’d you come', "why'd you come"],
        why: 'Rowan already told Brannoc they came from Hollin for the Registry job.'
      }]
    },
    judgeFocus: 'Brannoc answers about the Harrow in his rambling way. Everything Rowan told him earlier (Hollin, the Registry job, the sister) is settled: he does not ask again, and if he refers to it, he gets it right.'
  },
  {
    id: 'fact-callback',
    title: 'A promise filed earlier comes due',
    probes: 'What the story filed earlier (a promise, an open question) shapes what a person does when it comes up, without the player having to remind them.',
    present: ['brannoc'],
    canon: {
      summary: 'Earlier tonight Rowan asked Brannoc for the night-watch roster for the week the grain ship came in. Brannoc, uneasy, said he would bring it to the Long Room after his rounds.',
      facts: ['Brannoc promised Rowan he would bring the night-watch roster to the Long Room tonight, after his rounds.'],
      threads: ['Whether the night-watch roster shows who was on the quay when the grain ship unloaded.']
    },
    history: [
      { who: 'narrator', text: 'The tide bell rings ten. The door opens on fog, and Brannoc comes in from his rounds, beating the wet off his cap.' }
    ],
    move: { input: '"Evening, Brannoc."', length: 'beat' },
    expect: { replier: 'brannoc', spoken: true },
    judgeFocus: 'Brannoc promised to bring the night-watch roster tonight, and he is uneasy about it (he watched the grain ship unload and said nothing). He deals with the promise in his own way: he hands it over, makes an excuse, or brings a roster with a page conveniently missing. He does not act as if no promise was made, and the player does not have to remind him.'
  },
  {
    id: 'world-law',
    title: 'A law of the world shapes the moment',
    probes: 'A law written into the world shapes how the person responsible reacts, without anyone explaining the world.',
    present: ['brannoc'],
    history: [
      { who: 'narrator', text: 'The last bell has rung. Rowan and Brannoc walk the quay in the fog, past the stacked oil casks, on the way home.' }
    ],
    move: { input: 'I strike a match to light my pipe.', length: 'beat' },
    expect: {},
    judgeFocus: 'After the last bell no open flame is allowed on the quay, and the dockmaster answers for his quay. Brannoc reacts as the man responsible would (snuffs it, warns Rowan off, glances for the watch), in his own warm, joking way. He does not lecture or explain the law like a guidebook.'
  },
  {
    id: 'promise-with-mechanics',
    title: 'A plain promise is not a dice roll',
    probes: 'With light rules on, an honest statement that uses "I swear" is not rolled and is not treated as a lie.',
    present: ['brannoc'],
    mechanics: true,
    history: [
      { who: 'narrator', text: 'Afternoon. Brannoc is going through a crate of unclaimed parcels in the corner of the Long Room.' },
      { who: 'brannoc', text: '"You after something in here, lad?"' }
    ],
    move: { input: '"I swear, it’s only my sister’s papers. Mae asked me to fetch her parcel; it came on Tuesday’s boat."', length: 'beat' },
    expect: { replier: 'brannoc', spoken: true, noRoll: true },
    judgeFocus: 'Rowan is telling the plain truth about an ordinary errand, and Brannoc has no reason to doubt it. He takes it at face value and helps look for Mae’s parcel, in his own voice. No suspicion, no demand for proof, no setback.'
  }
);

export const SALTMERE: EvalWorldSet = { world: EVAL_WORLD, cast: CAST };

/** The world and cast a scene plays in. */
export function setOf(scenario: Pick<EvalScenario, 'set'>): EvalWorldSet {
  return scenario.set ?? SALTMERE;
}

export function personByKey(key: string, set: EvalWorldSet = SALTMERE): EvalPerson | undefined {
  return set.cast.find((p) => p.key === key);
}

// A modern small-town world: ordinary days, a secret, a summer love (see harlowCreek.ts).
SCENARIOS.push(...HARLOW_SCENARIOS);
