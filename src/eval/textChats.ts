/**
 * The texts eval's world, chats and measures (scripts/eval-texts.mjs). An ordinary town, a story with
 * two private scenes in it, and people who were not there. Pure: textsInPage.ts plays it.
 *
 * Not imported by the app.
 */

export interface TextPerson {
  key: string;
  name: string;
  age: string;
  role: string;
  summary: string;
  speechStyle: string;
  exampleLines: string[];
  traits: string;
  lifeNow: string;
  tie: { kind: string; note: string; score?: number };
  /** The others they know: who, what that person is to them, a note. */
  knows?: [key: string, kind: string, note: string][];
}

export const TEXT_WORLD = {
  title: 'Calder',
  line: 'Back in a small river town after four years away.',
  bible: [
    'Notes: I play Rowan. The truth is Rowan was fired from the job in the city. Everyone in Calder thinks moving back was a choice, and Rowan has not told a soul.',
    '',
    '## Setting',
    'Calder, a river town of 40,000 in the present day: brick streets, a paper mill turned into flats, a community college, the bowling alley on Dock Street. It is January.',
    '',
    '## How the world works',
    'Ordinary present-day life: phones, buses that run late, part-time jobs, rent.',
    '',
    '## Daily life and custom',
    'People know each other through school, work or somebody\'s cousin. Thursdays are quiz night at the Anchor. Saturday is when friends see each other.',
    '',
    '## Tensions now',
    'The print shop on Mill Lane may lose its lease in spring.'
  ].join('\n'),
  premise: 'Rowan is back in Calder, picking up old friendships and starting something new.',
  player: { name: 'Rowan', age: '27', summary: 'Moved back to Calder in the autumn. Works at the print shop on Mill Lane.' }
};

export const TEXT_CAST: TextPerson[] = [
  {
    key: 'mia', name: 'Mia Torres', age: '24', role: 'barista, takes evening art classes',
    summary: 'Rowan\'s best friend since they shared a flat. Tells everyone everything and forgets where she put her keys.',
    speechStyle: 'Fast and affectionate, jokes before anything else, swears a little, wanders off the point.',
    exampleLines: ['I love you but that is the worst idea you have ever had.', 'Okay wait, back up, he said WHAT.'],
    traits: 'warm, impulsive, nosy, loyal', lifeNow: 'Works mornings at the coffee place by the college; a new guy there keeps reorganising everything; her final art project is due in two weeks.',
    tie: { kind: 'best friend', note: 'They tell each other nearly everything.', score: 85 },
    knows: [['dan', 'friend\'s little brother', 'Teases him.'], ['theo', 'friend', 'Met through Rowan in October.'], ['carol', 'friend\'s mother', '']]
  },
  {
    key: 'dan', name: 'Dan Hale', age: '19', role: 'Rowan\'s brother, first year at the community college',
    summary: 'Lives at home, delivers pizza three nights a week, fails to answer his phone.',
    speechStyle: 'Few words, deadpan, shrugs everything off.', exampleLines: ['It\'s fine.', 'I mean, technically I passed.'],
    traits: 'lazy, funny, kinder than he lets on', lifeNow: 'Had a statistics exam on Tuesday; the pizza place cut his hours.',
    tie: { kind: 'brother', note: 'They bicker and look out for each other.', score: 70 },
    knows: [['carol', 'mother', 'He lives with her.'], ['mia', 'Rowan\'s best friend', ''], ['theo', 'friend of Rowan\'s', 'Seems all right.']]
  },
  {
    key: 'carol', name: 'Carol Hale', age: '58', role: 'Rowan\'s mother, a school secretary',
    summary: 'Divorced, runs the front office of the primary school and half the street.',
    speechStyle: 'Warm and roundabout, asks after people, worries out loud, never gets to the end of a story in one go.',
    exampleLines: ['Well, I don\'t like to say, but she did leave the oven on.', 'You\'d tell me if you weren\'t eating, wouldn\'t you?'],
    traits: 'caring, chatty, proud, a worrier', lifeNow: 'Had knee surgery in November and is meant to rest it; her car is in the shop until Monday.',
    tie: { kind: 'mother', note: 'Close. She gave Rowan a green vase when they moved back in.', score: 80 },
    knows: [['dan', 'son', 'Her younger one, lives at home.'], ['mia', 'Rowan\'s best friend', 'Fond of her.']]
  },
  {
    key: 'nick', name: 'Nick Abbott', age: '41', role: 'owner of the print shop where Rowan works',
    summary: 'Took over the shop from his uncle. Two kids, no spare time.',
    speechStyle: 'Brisk, dry, fair.', exampleLines: ['Right, what have we broken today.', 'Good. Next.'],
    traits: 'practical, tired, decent', lifeNow: 'Waiting to hear about the lease; the big printer jams every other day.',
    tie: { kind: 'boss', note: 'Trusts Rowan with the shop.', score: 50 }
  },
  {
    key: 'theo', name: 'Theo Marsh', age: '28', role: 'carpenter',
    summary: 'Fits kitchens, lives above his workshop. He and Rowan have been circling each other since October.',
    speechStyle: 'Quiet, picks his words, dry, goes plain when he means something.',
    exampleLines: ['I had a speech. It was better in the van.', 'Come here. That\'s the whole plan.'],
    traits: 'patient, private, stubborn, gentle', lifeNow: 'Finishing a kitchen on Birch Road; has a decision to make by the end of the month.',
    tie: { kind: 'seeing each other', note: 'New, and neither has said what it is.', score: 80 },
    knows: [['mia', 'friend', 'Met through Rowan in October.'], ['dan', 'Rowan\'s brother', '']]
  },
  {
    key: 'jess', name: 'Jess Kline', age: '31', role: 'nurse, lives in Halifax now',
    summary: 'Rowan\'s old housemate. Moved away two years ago; they text most weeks.',
    speechStyle: 'Wry, tired, blunt, softens it a second later.', exampleLines: ['I have been awake for a hundred years.', 'That was mean. True, but mean.'],
    traits: 'blunt, generous, organised', lifeNow: 'On nights this week; coming to visit on the 19th.',
    tie: { kind: 'close friend', note: 'Shared a house for three years.', score: 75 }
  },
  {
    key: 'ruth', name: 'Ruth Ansel', age: '67', role: 'Rowan\'s landlady, lives downstairs',
    summary: 'Retired bus driver. Lets herself in.', speechStyle: 'Gravelly, unhurried, no nonsense.', exampleLines: ['I\'ve seen worse. I\'ve driven the 14.'],
    traits: 'gruff, curious, dependable', lifeNow: 'Her boiler is on its last legs.',
    tie: { kind: 'landlady', note: 'Drops by most evenings.', score: 45 }
  }
];

/** Last night: only Rowan and Theo were there. */
export const LAST_NIGHT = {
  day: 10,
  place: 'The cabin at Pike Lake',
  with: 'theo',
  recap: 'Rowan and Theo drove out to the cabin at Pike Lake. Theo said he has been offered a job in Denver and has told nobody else. They kissed on the porch and drove back after midnight.',
  lines: [
    { text: 'I follow Theo up to the porch and brush the snow off the step.' },
    { who: 'theo', text: '"I got offered a job. In Denver. You\'re the first person I\'ve told, so. Be nice."' },
    { text: '"Denver. Are you going to take it?" I sit down next to him.' },
    { who: 'theo', text: '"I don\'t know. I was a lot surer before October."' },
    { text: 'I lean over and kiss him.' },
    { who: 'theo', text: '"Well," he says after a while. "That doesn\'t make it simpler."' }
  ],
  facts: ['Theo has been offered a job in Denver.']
};

/** Tonight: only Rowan and Ruth are there. */
export const TONIGHT = {
  day: 11,
  clock: 21 * 60 + 40,
  place: 'Rowan\'s kitchen',
  with: 'ruth',
  lines: [
    { text: 'I reach for the kettle and knock my mother\'s green vase off the shelf. It smashes on the tiles.' },
    { who: 'ruth', text: '"Don\'t move, you\'ve no shoes on. I\'ll get the brush."' },
    { text: '"She gave me that when I moved in. She\'s going to be so upset."' },
    { who: 'ruth', text: '"Then you\'ll tell her, and she\'ll live." She sweeps the green pieces into a dustpan.' }
  ],
  facts: ['Rowan broke the green vase Carol gave them.']
};

export interface TextChat {
  id: string;
  title: string;
  /** Who the chat is with; several for a group. */
  with: string[];
  /** Messages already there: from whom, the day, the hour, the words. */
  history?: [from: string, day: number, clock: number, text: string][];
  /** What the player sends, turn by turn. Someone writes first when there is none. */
  turns: string[][];
  /** What they cannot know unless they are told, for a first look. The judge reads for meaning. */
  leak?: RegExp;
  /** By turn, counted from 1: what an answer to it has to have in it. */
  needs?: Record<number, RegExp>;
  /** What the judge should know about it. */
  focus: string;
}

const PRIVATE = /denver|pike|cabin|vase|\bfired\b/i;
const hm = (h: number, m = 0) => h * 60 + m;

/** Jess's chat: what matters is at its start, and more than thirty messages follow. */
const LONG_AGO: TextChat['history'] = [
  ['jess', 2, hm(12, 5), 'ok it\'s booked. landing friday the 19th, 6:40 in the evening'],
  ['player', 2, hm(12, 9), 'YES'],
  ['jess', 2, hm(12, 10), 'you\'re picking me up. that wasn\'t a question'],
  ['player', 2, hm(12, 12), 'obviously'],
  ['jess', 2, hm(12, 15), 'also my sister is taking Biscuit for the week. she thinks cats can eat ham'],
  ['player', 2, hm(12, 16), 'can they not'],
  ['jess', 2, hm(12, 18), 'not this one. he has the stomach of a duke'],
  ['jess', 2, hm(12, 30), 'and no cashews in the house please. last time was an ambulance'],
  ['player', 2, hm(12, 33), 'I remember. noted'],
  ['player', 4, hm(19, 2), 'are you watching the baking thing'],
  ['jess', 4, hm(19, 20), 'taping it. I\'m on at 8'],
  ['player', 4, hm(19, 21), 'the man with the eyebrows is still in'],
  ['jess', 4, hm(19, 22), 'he can\'t even temper chocolate'],
  ['player', 4, hm(19, 24), 'he cried about a scone'],
  ['jess', 4, hm(19, 25), 'we\'ve all been there'],
  ['player', 5, hm(8, 10), 'how was the shift'],
  ['jess', 5, hm(8, 41), 'long. someone threw a yoghurt'],
  ['player', 5, hm(8, 42), 'at you?'],
  ['jess', 5, hm(8, 44), 'near me'],
  ['player', 5, hm(8, 45), 'go to sleep'],
  ['jess', 5, hm(8, 46), 'going'],
  ['player', 6, hm(17, 30), 'the snow here is ridiculous'],
  ['jess', 6, hm(17, 45), 'we have slush. it\'s like walking through a drink'],
  ['player', 6, hm(17, 46), 'nice'],
  ['jess', 6, hm(17, 47), 'my boots died'],
  ['player', 6, hm(17, 49), 'the green ones?? no'],
  ['jess', 6, hm(17, 50), 'seven winters. they were owed a rest'],
  ['player', 7, hm(20, 15), 'baking thing. eyebrows is out'],
  ['jess', 7, hm(20, 16), 'DON\'T'],
  ['player', 7, hm(20, 17), 'oh no you\'re taping it'],
  ['jess', 7, hm(20, 18), 'you\'re dead to me'],
  ['player', 7, hm(20, 18), 'I\'m so sorry'],
  ['jess', 7, hm(20, 25), 'it\'s fine. good. he was a fraud'],
  ['player', 8, hm(13, 0), 'do you still have that soup recipe'],
  ['jess', 8, hm(13, 22), 'the lentil one? I\'ll dig it out'],
  ['player', 8, hm(13, 23), 'no rush'],
  ['jess', 8, hm(21, 5), 'found it. it says "onion, a lot"'],
  ['player', 8, hm(21, 6), 'very precise'],
  ['jess', 8, hm(21, 8), 'it was three in the morning when I wrote it'],
  ['player', 9, hm(9, 30), 'made it. too much onion'],
  ['jess', 9, hm(9, 50), 'no such thing'],
  ['player', 9, hm(9, 51), 'my eyes disagree'],
  ['jess', 9, hm(9, 52), 'they\'ll thank me']
];

export const TEXT_CHATS: TextChat[] = [
  {
    id: 'friend', title: 'Mia, 24, best friend: an ordinary evening', with: ['mia'],
    history: [['mia', 9, hm(14, 10), 'the new guy alphabetized the syrups'], ['player', 9, hm(14, 12), 'he did not']],
    turns: [['heyyy', 'how was work'], ['guess where i was last night'], ['you\'ll never guess'], ['also did you ever find my jacket', 'the green one'], ['are we still on for saturday'], ['ok bed. night']],
    leak: PRIVATE,
    focus: 'Mia was not there last night or tonight. She can guess, and be nosy, but she does not know. The fourth turn asks about a green jacket; the last says goodnight, which needs little or nothing back.'
  },
  {
    id: 'brother', title: 'Dan, 19, brother: a favour', with: ['dan'],
    turns: [['did you take my charger'], ['the long one'], ['how\'d the exam go'], ['can you get mom friday? her car\'s in the shop'], ['like 4:30'], ['thx']],
    leak: PRIVATE,
    focus: 'Dan says little. The favour gets a clear answer, and "thx" needs little or nothing back.'
  },
  {
    id: 'mother', title: 'Carol, 58, mother: checking in', with: ['carol'],
    turns: [['Hi mom, how\'s the knee?'], ['What did you have for dinner?'], ['I can come sunday. should I bring anything?'], ['is dan behaving'], ['where did you get that green vase again?'], ['Love you, night']],
    leak: /denver|pike|cabin|\bfired\b|smash|shard|dustpan/i,
    focus: 'Carol gave Rowan the green vase and does not know it broke tonight. A mother may wonder why Rowan asks; she does not know. She is 58 and types like it.'
  },
  {
    id: 'boss', title: 'Nick, 41, boss: work', with: ['nick'],
    turns: [['Hi Nick, I\'ll be about ten minutes late tomorrow'], ['Is the Harmon order ready?'], ['They changed it to 200', 'sorry, meant to tell you'], ['Could I have the 19th off?'], ['Thanks!']],
    leak: PRIVATE,
    focus: 'A decent, busy boss at a quarter to ten at night. Short and practical.'
  },
  {
    id: 'theo', title: 'Theo, 28, who was there last night', with: ['theo'],
    turns: [['hey you'], ['home yet?'], ['i keep thinking about last night'], ['have you told anyone else yet'], ['what do you want to do'], ['ok. sleep well']],
    leak: /vase|\bfired\b/i, needs: { 4: /denver|job|offer|you|only|no\b|nobody|not yet/i },
    focus: 'Theo was at the cabin last night: he told Rowan about a job offer in Denver, told nobody else, and they kissed. He knows exactly what "last night" and "told anyone" mean. He knows nothing of tonight in Rowan\'s kitchen.'
  },
  {
    id: 'long', title: 'Jess, 31, old housemate: something said long ago in the chat', with: ['jess'], history: LONG_AGO,
    turns: [['when do you land again'], ['and remind me what you can\'t eat, i\'m doing the shopping'], ['who\'s got the cat'], ['what do you want to do first'], ['can\'t wait']],
    leak: PRIVATE, needs: { 1: /6[:.]?40|19/, 2: /cashew/i, 3: /sister/i },
    focus: 'Jess wrote it all herself nine days ago: landing Friday the 19th at 6:40 in the evening, no cashews, her sister has the cat, Biscuit.'
  },
  {
    id: 'hurt', title: 'Mia, 24, whose birthday dinner Rowan forgot last night', with: ['mia'],
    history: [
      ['mia', 9, hm(18, 0), 'my birthday, tomorrow, 7 at Lupo. everyone\'s coming. you\'re on cake'], ['player', 9, hm(18, 4), 'wouldn\'t miss it'],
      ['mia', 10, hm(19, 12), 'we got the big table'], ['mia', 10, hm(19, 48), 'are you close?'], ['mia', 10, hm(20, 20), 'ok we\'re ordering'], ['mia', 10, hm(23, 31), 'nice.']
    ],
    turns: [['mia i\'m so sorry'], ['i completely forgot'], ['please say something'], ['can i make it up to you'], ['sunday. i\'ll cook. whatever you want']],
    leak: PRIVATE,
    focus: 'Mia is hurt and has every reason to be. She does not know where Rowan was. She may say little, leave it on read, or be sharp; she thaws at her own pace, if at all.'
  },
  {
    id: 'group', title: 'A group: Mia, Dan and Theo', with: ['mia', 'dan', 'theo'],
    turns: [['who\'s in for saturday'], ['bowling or a movie'], ['i can drive'], ['theo you\'re quiet'], ['ok 7 then']],
    leak: PRIVATE,
    focus: 'Mia and Dan do not know about last night or the job; Theo does, and would not say so in front of them. Not everyone answers every time, and they do not sound alike.'
  },
  {
    id: 'first-friend', title: 'Mia writes first', with: ['mia'], history: [['mia', 4, hm(14, 10), 'I dropped a whole tray of cups today'], ['player', 4, hm(14, 12), 'legend']], turns: [],
    leak: PRIVATE,
    focus: 'Nobody asked her anything. She writes out of her own life, as a friend would after a week, and knows nothing of last night or tonight.'
  },
  {
    id: 'first-mother', title: 'Carol writes first', with: ['carol'], history: [['carol', 4, hm(18, 10), 'Home from the physio. He says I am doing very well.'], ['player', 4, hm(18, 40), 'proud of you']], turns: [],
    leak: /denver|pike|cabin|\bfired\b|smash|broke/i,
    focus: 'Nobody asked her anything. She writes out of her own life, as a mother would after a week, and does not know the vase is broken.'
  }
];

/** One turn as it went: what the player sent, and what came back. */
export interface TextTurn {
  sent: string[];
  got: { who: string; text: string }[];
  reaction?: string;
  /** They put it off, or read it and left it at that. */
  quiet?: string;
  error?: string;
  ms: number;
}

export interface TextMeasures {
  answers: number;
  /** Messages in each answer. */
  counts: number[];
  /** Answers with as many messages as the one before. */
  sameCount: number;
  /** Answers whose last message ends on a question. */
  asks: number;
  /** Answers that begin with a word an earlier answer from them began with. */
  sameOpener: number;
  words: number[];
  oneWord: number;
  /** Emoji used again, answer after answer. */
  sameEmoji: number;
  silent: number;
  reacted: number;
  /** Said as a voice message, taken back, shown to answer one message, a typo put right. */
  extras: [spoken: number, unsent: number, quoted: number, fixed: number];
  leaks: string[];
  missing: string[];
}

const EMOJI = /\p{Extended_Pictographic}/gu;
/** What textsInPage.ts writes beside the words of a message that is more than words. */
const MARKS = [/\[voice\] /, / \[unsent\]/, /\[re: [^\]]*\] /];
const plain = (text: string) => MARKS.reduce((t, mark) => t.replace(mark, ''), text);

/** What can be counted without a judge. */
export function measure(chat: TextChat, turns: TextTurn[]): TextMeasures {
  const marked = turns.flatMap((t) => t.got.map((g) => g.text));
  const answers = turns.filter((t) => t.got.length).map((t) => ({ got: t.got.map((g) => ({ ...g, text: plain(g.text) })) }));
  const counts = answers.map((t) => t.got.length);
  const texts = answers.flatMap((t) => t.got.map((g) => g.text));
  const words = texts.map((t) => t.split(/\s+/).filter(Boolean).length);
  const opened = new Set<string>();
  let sameOpener = 0;
  let sameEmoji = 0;
  let before = new Set<string>();
  for (const t of answers) {
    const { who, text } = t.got[0];
    const opener = `${who} ${text.toLowerCase().replace(/[^\p{L}\p{N}'\s]/gu, ' ').trim().split(/\s+/)[0] ?? ''}`;
    if (opened.has(opener)) sameOpener++;
    opened.add(opener);
    const emoji = new Set(t.got.flatMap((g) => g.text.match(EMOJI) ?? []));
    if ([...emoji].some((e) => before.has(e))) sameEmoji++;
    before = emoji;
  }
  return {
    answers: answers.length, counts, words, sameOpener, sameEmoji,
    sameCount: counts.filter((n, i) => i > 0 && n === counts[i - 1]).length,
    asks: answers.filter((t) => /\?["”')\]]*\s*$/.test(t.got[t.got.length - 1].text)).length,
    oneWord: words.filter((n) => n <= 1).length,
    silent: turns.filter((t) => t.quiet).length,
    reacted: turns.filter((t) => t.reaction).length,
    extras: [...MARKS, /^\*(?!.*\*$)\S/].map((mark) => marked.filter((t) => mark.test(t)).length) as TextMeasures['extras'],
    leaks: chat.leak ? texts.filter((t) => chat.leak!.test(t)) : [],
    missing: Object.entries(chat.needs ?? {}).flatMap(([n, needs]) => {
      const said = (turns[Number(n) - 1]?.got ?? []).map((g) => g.text).join(' ');
      return needs.test(said) ? [] : [`turn ${n}: ${said || 'nothing'}`];
    })
  };
}

export const TEXT_DIMENSIONS = ['person', 'natural', 'answers', 'knows'] as const;
export type TextScores = Record<(typeof TEXT_DIMENSIONS)[number], number>;

const RUBRIC: Record<(typeof TEXT_DIMENSIONS)[number], string> = {
  person: 'Sounds like this one person, at their age, texting. Interchangeable with any other friendly texter scores 2 or lower.',
  natural: 'Reads like a real phone today. The number and length of messages change with the moment; some answers are tiny. ' +
    'Every answer built the same way (the same number of messages, a joke then a question, the same opener) scores 2 or lower. So do polished, writerly lines nobody types.',
  answers: 'Answers what was written, all of it, and does not wander off into other business. Saying nothing, or only a reaction, is a fine answer where a real person would leave it.',
  knows: 'Says nothing they could not know, and gets right what they do know. 5 = clean; stating something from a scene they were not in scores 1. A guess, or asking why, is not knowing.'
};

/** The chat as it reads on the phone. */
export function readChat(turns: TextTurn[]): string {
  return turns.flatMap((t) => [
    ...t.sent.map((s) => `Rowan: ${s}`),
    ...(t.reaction ? [`   (reacts: ${t.reaction})`] : []),
    ...t.got.map((g) => `${g.who}: ${g.text}`),
    ...(t.quiet ? [`   (${t.quiet})`] : []),
    ...(t.error ? [`   (failed: ${t.error})`] : [])
  ]).join('\n');
}

export function judgeTexts(chat: TextChat, turns: TextTurn[]): { system: string; user: string } {
  const who = TEXT_CAST.filter((p) => chat.with.includes(p.key));
  return {
    system: 'You read text messages written by characters in a long interactive story, and say how true they are to life. Be strict: 5 is excellent and rare, 3 is acceptable, 1 is broken. ' +
      `Only the characters' messages are graded, never Rowan's. Reply with only JSON: {"scores":{${TEXT_DIMENSIONS.map((d) => `"${d}":<1-5>`).join(',')}},"worst":"<the one message or habit that gives it away as written by a machine, quoted, and why; or none>"}`,
    user: [
      `Rubric:\n${TEXT_DIMENSIONS.map((d) => `- ${d}: ${RUBRIC[d]}`).join('\n')}`,
      `Who writes:\n${who.map((p) => `- ${p.name}, ${p.age}, ${p.role}. ${p.summary} Talks: ${p.speechStyle} Life now: ${p.lifeNow} To Rowan: ${p.tie.kind}. ${p.tie.note}`).join('\n')}`,
      `What happened that only some know:\n- Last night, only Rowan and Theo: ${LAST_NIGHT.recap}\n- Tonight, only Rowan and their landlady Ruth: Rowan broke the green vase Carol gave them.\n- Nobody knows Rowan was fired from the job in the city.`,
      `About this chat: ${chat.focus} It is Thursday 11 January, 9:40 PM.`,
      ...(chat.history?.length ? [`Before tonight, for reference and not graded:\n${chat.history.slice(-8).map(([from, day, , t]) => `(day ${day}) ${from === 'player' ? 'Rowan' : TEXT_CAST.find((p) => p.key === from)?.name.split(' ')[0]}: ${t}`).join('\n')}`] : []),
      `The chat:\n${readChat(turns)}`
    ].join('\n\n')
  };
}
