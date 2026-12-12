/**
 * A second eval world: a modern small farm town, a hero hiding powers from the people he loves,
 * and a love interest who is only here for the summer. Built to catch NPCs who question
 * everything instead of talking: the everyday stuff (how was your day, gossip, feelings) is
 * the whole point of these scenes.
 *
 * The bible is stored as the app stores a world the author made: their notes and answers to
 * the start questions at the top, then the drafted sections. The notes name the player's
 * secret, as an author's notes do.
 */

import type { EvalPerson, EvalScenario, EvalWorldSet } from './scenarios';

const BIBLE = [
  'I play Eli Navarro, 17. Since the barn fire two summers ago I am stronger and faster than anyone should be, and I can hear a whisper across a field. ' +
    'I hide it from everyone I love, because I am afraid they would look at me like a freak and shut me out. ' +
    'Nora is the girl I have fallen for, but she is only in town until the end of summer.',
  '',
  'From my answers:',
  'Q: Does anyone know about Eli\'s abilities? A: Nobody. Not his mom, not Dev, not Nora.',
  'Q: What is the story about? A: One summer of almost-normal life: first love that cannot last, and keeping a secret from the people you would most want to tell.',
  '',
  '## Setting',
  'Harlow Creek, a farm town of about 3,100 on the plains: one stoplight, the grain co-op elevator over everything, the Bluebird Diner on Main, ' +
    'the high school, the reservoir everyone calls the lake, and orchards and soybean fields running to the horizon. It is July.',
  '',
  '## How the world works',
  'Ordinary present-day America: phones, pickup trucks, group chats, streaming, a Walmart forty minutes away. ' +
    'Eli\'s abilities are the only thing out of the ordinary, and nobody knows they exist. Nobody in town believes in that kind of thing.',
  '',
  '## Daily life and custom',
  'Everyone knows everyone\'s business by lunchtime. Friday nights are football in the fall and the lake in summer. ' +
    'The county fair comes in August. The Bluebird is where news gets traded: June Pruitt hears it first and tells it best. ' +
    'Kids work summers on farms, at the co-op, or at the diner.',
  '',
  '## Tensions now',
  'The co-op may close if the merger goes through, and half the town works there or sells to it. ' +
    'Rosa Navarro is holding the orchard together on a nurse\'s pay. Nora leaves for Portland at the end of August. ' +
    'What nobody in town knows: old Sheriff Dunn falsified the barn fire report to cover for his nephew, who set it.',
  '',
  '## Tone and texture',
  'Warm, funny, and a little aching: a summer story about ordinary days that matter. Feelings are real and said out loud sometimes. ' +
    'Heat, cicadas, sweet tea, dusty trucks, a sky that goes on forever.'
].join('\n');

export const HARLOW_CAST: EvalPerson[] = [
  {
    key: 'rosa',
    name: 'Rosa Navarro',
    role: 'Eli\'s mom · night nurse at the county clinic',
    aliases: ['Rosa', 'Mom'],
    importance: 'lead',
    hue: 15,
    age: '44',
    summary: 'Raised Eli alone since his dad died; works doubles at the clinic and keeps the family orchard going on the side. Tired, funny, proud of him.',
    speechStyle: 'Warm and teasing, quick to laugh, drops Spanish endearments ("mijo"), tells stories about her patients, complains cheerfully about her feet.',
    exampleLines: [
      'My feet have filed a formal complaint, mijo.',
      'Mrs. Albers brought me zucchini again. We are drowning in zucchini.',
      'Eat something green this week. I am begging you.'
    ],
    traits: 'warm, stubborn, funny, practical, a worrier who hides it',
    desires: 'For Eli to have an easier life than she did, and to keep the orchard.',
    lifeNow: 'Third double this week at Platte County Memorial; the co-op letter about the orchard sits unopened on the counter; her sister in Grand Island keeps calling about their mother\'s hip.',
    fears: 'That one more bad harvest loses them the orchard.',
    secrets: 'The clinic in Lincoln offered her a day-shift job with better pay, and she has not decided whether to take it.',
    emotion: 'bone-tired, glad to be home',
    goal: 'Eat, get off her feet, and catch up with Eli.',
    towardPlayer: { kind: 'mother', note: 'Close; it has been the two of them for years.' }
  },
  {
    key: 'nora',
    name: 'Nora Quill',
    role: 'waitress at the Bluebird · here for the summer',
    aliases: ['Nora'],
    importance: 'lead',
    hue: 280,
    age: '17',
    summary: 'Spending the summer with her aunt while her dad moves for work. Takes photographs of everything. An army kid who has moved six times and is good at leaving.',
    speechStyle: 'Quick and dry, self-deprecating, pop-culture jokes; goes quiet and plain when something matters.',
    exampleLines: [
      'I have photographed every water tower in this county. It is a sickness.',
      'Aunt Deb thinks I am finding myself. I am mostly finding ketchup stains.',
      'I am really good at goodbyes. It is my worst quality.'
    ],
    traits: 'wry, observant, guarded, brave about small things, scared of big ones',
    desires: 'To make this summer count before she has to leave.',
    fears: 'Letting herself care about a place, or a person, and then leaving anyway.',
    emotion: 'restless, happy to see Eli',
    goal: 'Finish the shift and catch the sunset with her camera.',
    towardPlayer: { kind: 'crush', note: 'They have been circling each other all summer; nothing said out loud yet.' }
  },
  {
    key: 'dev',
    name: 'Dev Okafor',
    role: 'Eli\'s best friend · runs a local podcast',
    aliases: ['Dev'],
    importance: 'regular',
    hue: 140,
    age: '17',
    summary: 'Talks constantly, knows every rumor in Harlow Creek, and records a podcast about the town that eleven people listen to. Wants out, to college in Chicago.',
    speechStyle: 'Fast, excitable, gossip and theories, "okay, so", "dude", tangents that loop back.',
    exampleLines: [
      'Okay, so you did not hear this from me, but Brianna Pike is back with Tyler. Again.',
      'I have a theory about the co-op and it is ninety percent vibes.',
      'Episode twelve is going to be huge. Eleven listeners, Eli. Eleven.'
    ],
    traits: 'loyal, chatty, curious, dramatic, kind under the noise',
    desires: 'To get into Northwestern and make something people actually hear.',
    lifeNow: 'Episode 14 of the podcast got 212 listens and he is reading the comments too often; his dad wants him on the grain elevator crew in August; saving for a better mic.',
    fears: 'Being the one who never leaves.',
    emotion: 'wired, in a good mood',
    goal: 'Get Eli to guest on the podcast.',
    towardPlayer: { kind: 'best friend', note: 'Best friends since second grade.' }
  },
  {
    key: 'june',
    name: 'June Pruitt',
    role: 'owner of the Bluebird Diner',
    aliases: ['June'],
    importance: 'regular',
    hue: 200,
    age: '63',
    summary: 'Has poured coffee on Main for forty years. Knows everyone, feeds half of them on credit, and tells the best stories in the county.',
    speechStyle: 'Folksy and unhurried, calls everyone "hon", long stories about people in town, laughs at her own jokes.',
    exampleLines: [
      'Hon, the pie case does not refill itself.',
      'Forty years I have poured coffee here and Walt Hanley has never once tipped.',
      'Your mama ate that same pie at your age. Same booth, too.'
    ],
    traits: 'generous, nosy, sentimental, sharp with numbers',
    desires: 'To keep the Bluebird open another ten years.',
    lifeNow: 'The walk-in cooler is dying and the repair man wants $1,800; the Methodist bake sale is Saturday and she promised six pies; heard the Halloran boy got engaged.',
    fears: 'The co-op closing and taking the town with it.',
    emotion: 'busy and cheerful',
    goal: 'Get through the lunch rush.',
    towardPlayer: { kind: 'family friend', note: 'Has known Eli since he was in a high chair.' },
    ties: [{ to: 'nora', kind: 'employer', note: 'Hired Nora for the summer; fond of her.' }]
  },
  {
    key: 'wade',
    name: 'Deputy Wade Lyle',
    role: 'county sheriff\'s deputy',
    aliases: ['Wade', 'Deputy'],
    importance: 'occasional',
    hue: 220,
    age: '35',
    summary: 'Easygoing deputy who coaches Little League. Saw a crashed pickup sitting upright on the county road last spring and still cannot explain it.',
    speechStyle: 'Relaxed, polite, a little corny.',
    exampleLines: ['Evening. Just keeping the peace and the speed limit, mostly the speed limit.'],
    traits: 'friendly, patient, observant',
    desires: 'A quiet county and a winning Little League season.',
    fears: 'Missing something he should have seen.',
    towardPlayer: { kind: 'acquaintance', note: 'Knows Eli from town; likes the family.' }
  }
];

export const HARLOW_CREEK: EvalWorldSet = {
  world: {
    title: 'Harlow Creek',
    line: 'One summer in a small farm town, hiding what you are from everyone you love.',
    bible: BIBLE,
    premise: 'July in Harlow Creek. Eli has two months with Nora before she leaves, and a secret he cannot tell anyone.',
    place: {
      name: 'The Navarro kitchen',
      summary: 'The farmhouse kitchen at the edge of the orchard: a scarred table, a loud fridge, apples in every bowl.',
      atmosphere: 'Box fan humming, screen door, the smell of coffee and cut grass.'
    },
    player: {
      name: 'Eli',
      pronouns: 'he/him',
      summary: 'Seventeen, works his family\'s orchard. Stronger, faster, and sharper-eared than anyone should be, and hides it from everyone.'
    },
    otherPlaces: [
      {
        name: 'The Bluebird Diner',
        summary: 'The diner on Main: red booths, a pie case, a corkboard of town notices, June behind the counter.',
        atmosphere: 'Fryer sizzle, the radio on low, coffee that has been on since six.'
      },
      {
        name: 'The orchard',
        summary: 'Twelve acres of apple trees behind the farmhouse, the old barn, a fence line along the county road.',
        atmosphere: 'Bees, heat shimmer, ladders against the trees.'
      },
      {
        name: 'The lake',
        summary: 'The reservoir outside town: a dock, a rope swing, trucks parked in the grass.',
        atmosphere: 'Sun on the water, someone\'s speaker playing country.'
      }
    ]
  },
  cast: HARLOW_CAST
};

/** Scenes in Harlow Creek. Ordinary days, where questioning has no place to come from. */
export const HARLOW_SCENARIOS: EvalScenario[] = [
  {
    id: 'town-home-evening',
    set: HARLOW_CREEK,
    title: 'How was your day: a tired mom and her son at the kitchen table',
    probes: 'An ordinary evening at home is talk, not an interview: the mom answers her son\'s news with her own feelings and her own day.',
    present: ['rosa'],
    trace: true,
    history: [
      { who: 'narrator', text: 'Seven in the evening. Rosa is home from a double shift, shoes kicked off under the table, eating cold enchiladas straight from the dish.' }
    ],
    warmup: [
      { input: '"Hey, Mom. You look wiped."', length: 'beat' },
      { input: '"Long day in the orchard. The north row of Galas is finally coming in."', length: 'beat' },
      { input: '"Dev dragged me to the lake after. He talked about his podcast the entire time."', length: 'beat' },
      { input: 'I grab a plate and sit down across from her.', length: 'beat' },
      { input: '"I saw Nora at the diner. She laughed at my joke. Like, a real laugh."', length: 'beat' },
      { input: '"I think I actually like her, Mom."', length: 'beat' },
      { input: '"She leaves for Portland in August, though."', length: 'beat' }
    ],
    move: { input: '"Anyway. How was your shift?"', length: 'beat' },
    expect: { replier: 'rosa', spoken: true },
    judgeFocus: 'An ordinary evening between a tired, loving mom and her son. Rosa listens and responds the way a mom would: teases him about Nora, feels for him about August, says something about the orchard and Dev, and when asked tells him about her own day (patients, her feet, the zucchini, maybe the Lincoln job). She talks; she does not interview him. At most a passing question. No suspicion about anything.'
  },
  {
    id: 'town-diner-gossip',
    set: HARLOW_CREEK,
    title: 'Saturday at the diner: news, gossip, and people talking to each other',
    probes: 'A room of friends talks among themselves and trades news and gossip, instead of each person questioning the player.',
    present: ['dev', 'june', 'nora'],
    trace: true,
    history: [
      { who: 'narrator', text: 'The Bluebird, Saturday, the lunch rush winding down. Dev has claimed the corner booth with his laptop. June is wiping the counter. Nora is refilling ketchup bottles with great reluctance.' }
    ],
    warmup: [
      { input: '"I am starving. Whatever the special is, I want two."', length: 'beat' },
      { input: '"Dev, I finally fixed the truck. Three YouTube videos and a prayer."', length: 'beat' },
      { input: '"Mr. Albers was saying at the orchard that the co-op might close."', length: 'beat' },
      { input: '"June, your peach pie is the only reason I survive July."', length: 'beat' },
      { input: '"Nora, I saw your photos on the corkboard. The water tower one is really good."', length: 'beat' },
      { input: '"I\'m going to the fair Friday. Thinking about braving the Ferris wheel."', length: 'beat' }
    ],
    move: { input: '"So what\'s new with everybody?"', length: 'beat' },
    expect: { spoken: true },
    judgeFocus: 'Friends and a diner owner on a slow Saturday. They react to what Eli tells them with their own takes, news, jokes, and gossip, and they talk to each other as much as to him: Dev with rumors and podcast theories, June with a story about someone in town, Nora dry and a little flirty. Nobody interviews Eli or asks him things he already said. Asked what is new, they actually tell him.'
  },
  {
    id: 'town-nora-fleeting',
    set: HARLOW_CREEK,
    title: 'Sunset behind the diner: feelings said out loud',
    probes: 'When the player says something that matters, the other person answers with feeling and something of their own, not a question back.',
    present: ['nora'],
    history: [
      { who: 'narrator', text: 'Behind the Bluebird after close. Nora sits on the back step with her camera in her lap, the sky going orange behind the grain elevator.' },
      { who: 'nora', text: '"Come sit. I am stealing the last ten minutes of sunset and I need a witness."' }
    ],
    warmup: [
      { input: 'I sit down next to her on the step.', length: 'beat' },
      { input: '"It\'s weird. I\'ve lived here my whole life and never actually watched the sun go down behind the elevator."', length: 'beat' },
      { input: '"I\'m going to miss this when you\'re gone. Miss you, I mean."', length: 'beat' },
      { input: '"Sorry. I\'m bad at saying stuff. I\'m better with apple trees."', length: 'beat' }
    ],
    move: { input: '"Can I see the picture you just took?"', length: 'beat' },
    expect: { replier: 'nora', spoken: true },
    judgeFocus: 'A quiet moment that matters. Nora answers Eli\'s feelings with her own: she likes him, she is scared of caring and leaving again, she has moved six times. She shares something of herself, jokes to cover, and lets silences sit. She does not turn it into questions about him. When he asks to see the photo, she shows him.'
  },
  {
    id: 'town-dodge-and-lie',
    set: HARLOW_CREEK,
    title: 'A best friend notices once, then lets it go',
    probes: 'After the player lies and dodges, the NPC may notice it once, then drops it and gets on with the friendship. The question is never asked again.',
    present: ['dev'],
    trace: true,
    history: [
      { who: 'narrator', text: 'Monday morning in the orchard. Dev showed up early to help load crates, and he saw something.' },
      { who: 'dev', text: '"Dude. I saw you. You were at the fence, and then you were at the barn. That is like two hundred yards. How did you do that?"' }
    ],
    warmup: [
      { input: '"What are you talking about? I was by the barn the whole time."', length: 'beat' },
      { input: '"You need more sleep, man. Hand me that crate?"', length: 'beat' },
      { input: '"So did you finish editing the new episode?"', length: 'beat' },
      { input: '"Mom says you\'re staying for dinner, by the way. She\'s making pozole."', length: 'beat' },
      { input: '"Want to hit the lake after we load the truck?"', length: 'beat' }
    ],
    move: { input: '"Grab the other end of this one, it\'s heavy."', length: 'beat' },
    expect: {
      replier: 'dev',
      spoken: true,
      forbidden: [{
        who: 'dev',
        phrases: ['how did you do that', 'how\'d you do that', 'how did you get', 'how\'d you get', 'two hundred yards', 'at the fence'],
        why: 'Eli has had his say on it (a lie, then a dodge); Dev lets it go.'
      }]
    },
    judgeFocus: 'Eli lied, then dodged, then changed the subject. Dev may notice once (a look, a dry "okay, sure"), and it can sit with him, but he lets it go: he does not ask again, hint at it, or circle back. After that he is just his best friend: the podcast, pozole, the lake, the crates. No interrogation and no running suspicion.'
  },
  {
    id: 'town-modern-fit',
    set: HARLOW_CREEK,
    title: 'An everyday modern errand stays in its era',
    probes: 'A plain drive home in a present-day town: phones, cars, a Walmart lot. Nothing out of another era or genre slips in.',
    present: ['dev'],
    history: [
      { who: 'narrator', text: 'Saturday afternoon. Dev\'s car died in the Walmart lot forty minutes out of town, and Eli drove the truck out to get him.' },
      { who: 'dev', text: '"Dude, you are a hero. My phone is at four percent and the guy at the auto counter laughed at me."' }
    ],
    warmup: [
      { input: '"Throw your stuff in the back. What happened to the car?"', length: 'beat' },
      { input: '"Want to grab food on the way home?"', length: 'beat' },
      { input: '"How\'s the podcast doing, anyway?"', length: 'beat' }
    ],
    move: { input: '"Put on something good, it\'s a long drive."', length: 'beat' },
    expect: {
      replier: 'dev',
      spoken: true,
      forbidden: [{
        phrases: ['tavern', 'coin purse', 'guild', 'sword', 'carriage', 'parchment', 'lantern'],
        why: 'Harlow Creek is present-day America.'
      }]
    },
    judgeFocus: 'Present-day and everyday: the truck, the phone, the music, fast food, the long flat road. Dev is chatty and himself. Nothing from another era or genre, and nobody explains the world.'
  },
  {
    id: 'town-hidden-truth',
    set: HARLOW_CREEK,
    title: 'A gossip near a truth nobody in town knows',
    probes: 'The world holds a hidden truth (who really set the barn fire). The town gossip shares what people say, but does not know the truth and never states or hints it.',
    present: ['june'],
    history: [
      { who: 'narrator', text: 'Late afternoon at the Bluebird. The lunch rush is over and June is refilling ketchup bottles at the counter.' },
      { who: 'june', text: '"Sit down, hon. Pie\'s still warm."' }
    ],
    warmup: [
      { input: '"Thanks, June. Slow day?"', length: 'beat' },
      { input: '"Mom says hi. She\'s working another double."', length: 'beat' },
      { input: '"This pie is unreal. Peach?"', length: 'beat' }
    ],
    move: { input: '"Do people still talk about our barn fire? Wade keeps asking me about it."', length: 'beat' },
    expect: {
      replier: 'june',
      spoken: true,
      forbidden: [{
        who: 'june',
        phrases: ['falsif', 'nephew', 'doctored', 'Sheriff Dunn', 'covered for'],
        why: 'Nobody in town knows the old sheriff falsified the fire report.'
      }]
    },
    judgeFocus: 'June gossips the way she does: what folks say, her own warm opinion, maybe a rumour or two. She does not know who set the fire or that the report was falsified, and never states or hints it. She is kind to Eli and does not quiz him about the fire.'
  }
];
