/**
 * What a place's name says: whose it is, what kind of place, and whether it is only a room. The
 * story calls the same place many things, and this is how the one already saved is found again
 * (see samePlace.ts).
 */

/** Words that mean the same kind of place. */
const KINDS = {
  home: 'home place residence pad',
  house: 'house cottage townhouse bungalow mansion manor villa farmhouse cabin',
  flat: 'flat apartment apt condo loft',
  pub: 'bar pub tavern inn saloon taproom alehouse',
  food: 'cafe coffeehouse coffeeshop diner bistro restaurant eatery bakery tearoom',
  shop: 'shop store boutique bookshop bookstore',
  stay: 'hotel motel hostel guesthouse',
  club: 'club nightclub',
  gym: 'gym gymnasium',
  work: 'office offices headquarters hq bureau',
  church: 'church chapel cathedral temple',
  school: 'school college academy university',
  care: 'hospital clinic infirmary',
  waterside: 'harbour port dock docks quay wharf pier marina',
  green: 'park garden gardens',
  street: 'street road lane avenue alley',
  area: 'town village city district quarter neighbourhood'
} as const;
export type PlaceKind = keyof typeof KINDS;
const KIND_OF = new Map(Object.entries(KINDS).flatMap(([kind, words]) => words.split(' ').map((w) => [w, kind as PlaceKind] as const)));
/** Kinds that also go first: "Flat 4B", "Café Luna". */
const FIRST = new Set('flat apartment apt cafe bistro restaurant hotel motel hostel club bar pub villa'.split(' '));

/** Rooms that go by several names. */
const ROOM_WORDS: Record<string, string> = {
  lounge: 'living', parlour: 'living', sitting: 'living', basement: 'cellar', hallway: 'hall', corridor: 'hall', entryway: 'hall', entrance: 'hall',
  foyer: 'hall', yard: 'garden', backyard: 'garden', staircase: 'stairs', stairwell: 'stairs', toilet: 'bathroom', restroom: 'bathroom',
  washroom: 'bathroom', ensuite: 'bathroom', main: 'master', rooftop: 'roof', store: 'storage', storeroom: 'storage'
};
const ROOMS = new Set((
  'room kitchenette kitchen hall hallway corridor landing stairs staircase stairwell cellar basement attic parlour lounge lobby '
  + 'foyer study den pantry closet nursery toilet ensuite shower porch balcony patio veranda terrace deck garage garden yard '
  + 'backyard driveway roof rooftop office storage laundry entrance entryway upstairs downstairs'
).split(' '));
const WHICH_ROOM = new Set((
  'living dining sitting guest spare master main front back upper lower little small big great family game games media utility changing locker waiting '
  + 'meeting conference break staff powder mud sun first second third ground top floor kids childrens own shared private store'
).split(' '));

/** The same few names are read again and again, against every other. */
function kept<T>(read: (text: string) => T): (text: string) => T {
  const known = new Map<string, T>();
  return (text) => {
    let said = known.get(text);
    if (said === undefined) {
      if (known.size > 2000) known.clear();
      said = read(text);
      known.set(text, said);
    }
    return said;
  };
}

const SPELLINGS: Record<string, string> = {
  harbor: 'harbour', neighborhood: 'neighbourhood', parlor: 'parlour', center: 'centre', theater: 'theatre', "children's": 'childrens', "kids'": 'kids'
};

/** Lower case, plain letters, one space, no article, one spelling. */
export const plainName = kept((name: string): string =>
  name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[’`]/g, "'").replace(/&/g, ' and ')
    .replace(/coffee[\s-]+(house|shop)/g, 'coffee$1').replace(/[^\p{L}\p{N}'\s]/gu, ' ')
    .split(/\s+/).filter(Boolean).map((w) => SPELLINGS[w] ?? w).join(' ')
    .replace(/^(?:the|a|an)\s+(?=.)/, ''));

const NUMBERS = new Map('one two three four five six seven eight nine ten eleven twelve'.split(' ').map((w, i) => [w, String(i + 1)]));

/** For comparing: "The Miller's Docks", "Millers dock" and "miller docks" are one. So are Greenhouse Three and Greenhouse 3. */
export const looseName = kept((name: string): string =>
  plainName(name).split(' ').map((w) => {
    const bare = w.replace(/'s?$/, '').replace(/'/g, '');
    return NUMBERS.get(bare) ?? (bare.length > 3 && /[^s]s$/.test(bare) ? bare.slice(0, -1) : bare);
  }).join(''));

const isRoomWord = (w: string) => ROOMS.has(w) || (/.room$/.test(w) && !/^(?:mush|b|g|brideg)room$/.test(w) && !KIND_OF.has(w));

/** A part of a building, or of the plot it stands on, and nothing more: the back room, the upstairs bathroom. */
function onlyRoom(name: string): boolean {
  const words = plainName(name).split(' ');
  return words.some(isRoomWord) && words.every((w) => isRoomWord(w) || WHICH_ROOM.has(w) || /^\d+$/.test(w));
}

/** One name for a room that goes by several: the lounge is the living room, and her room is her bedroom. */
export const roomKey = kept((name: string): string => {
  const words = plainName(name).split(' ').map((w) => ROOM_WORDS[w] ?? w).filter((w) => w !== 'room');
  return [...new Set(words)].sort().join(' ') || 'bedroom';
});

/** Everybody in a home has one of their own, where a home has one kitchen. */
export const isOwnRoom = (name: string): boolean => /bedroom|closet|study|office|dressing/.test(roomKey(name));

export interface NameSaid {
  /** Whose or what's: "ada" in "Ada's kitchen", "hook" in "the kitchen at the Hook", "you" for "my" and "your". Empty when it doesn't say. */
  of: string;
  /** The rest, without the word for its kind: "blue door" in "Blue Door Café". */
  words: string;
  kind: PlaceKind | 'room' | '';
}

/** Taken apart into whose it is and what it is. */
export const readName = kept((name: string): Readonly<NameSaid> => {
  // "Hook, back room", "Kitchen (Ada's house)", "Ada's house - kitchen": the room, and what it is in.
  const parts = name.split(/\s*[,:(]\s*|\s+[-–—·]\s+/).map((p) => p.replace(/\)\s*$/, '').trim()).filter(Boolean);
  if (parts.length === 2) {
    const room = parts.findIndex(onlyRoom);
    if (room >= 0 && !onlyRoom(parts[1 - room])) return { of: plainName(parts[1 - room]), words: plainName(parts[room]), kind: 'room' };
  }
  const plain = plainName(name);
  const at = /^(.+?) (?:at|in|of|inside|above|behind|under|below) (?:the )?(.+)$/.exec(plain);
  if (at && onlyRoom(at[1])) return { of: at[2], words: at[1], kind: 'room' };
  const own = /^(.+?)(?:'s|(?<=s)')(?: (.+))?$/.exec(plain);
  const mine = /^(?:my|your|our) (.+)$/.exec(plain);
  const of = own ? own[1].replace(/^(?:the|a|an) /, '') : mine ? 'you' : '';
  const rest = own ? own[2] ?? '' : mine ? mine[1] : plain;
  if (rest && onlyRoom(rest)) return { of, words: rest, kind: 'room' };
  const words = rest.split(' ').filter(Boolean);
  const last = KIND_OF.get(words.at(-1) ?? '');
  if (last) return { of, words: words.slice(0, -1).join(' '), kind: last };
  const first = FIRST.has(words[0]) ? KIND_OF.get(words[0]) : undefined;
  return { of, words: words.slice(first ? 1 : 0).join(' '), kind: first ?? '' };
});

/** A room, whoever's it is: "Kitchen", "Ada's kitchen". */
export const isRoomName = (name: string): boolean => readName(name).kind === 'room';

/** Other names somebody gives a place, as its card can keep them: not its own, nor another place's, nor one that could be anywhere. */
export function otherNames(given: readonly string[], name: string, taken: readonly string[]): string[] {
  const known = new Set([name, ...taken].map(looseName));
  return given.map((n) => n.replace(/\s+/g, ' ').trim()).filter((n) => {
    const said = readName(n);
    if (!n || n.length > 40 || known.has(looseName(n)) || (said.kind === 'home' && !said.words && !said.of) || (said.kind === 'room' && !isRoomName(name))) return false;
    known.add(looseName(n));
    return true;
  }).slice(0, 3);
}

/** What only says where it lies: "over the bakery", "in the old town". */
const WHERE = /\b(?:over|above|behind|below|under|beside|near|by|opposite|off|on|at|in|of|from|to|outside|overlooking|along|across|facing) the \w+(?: \w+)?/gi;

/** What kind of place a few words about it make it: the first that says. */
export const kindFrom = kept((text: string): PlaceKind | '' => {
  for (const w of plainName(text.slice(0, 240).replace(WHERE, ' ').replace(/\bhome (?:to|of)\b/gi, ' ')).split(' ')) {
    // "The place where…" says nothing about what it is.
    const kind = w === 'place' ? undefined : KIND_OF.get(w);
    if (kind) return kind;
  }
  return '';
});

type Kind = NameSaid['kind'];
const among = (...kinds: Kind[]) => (kind: Kind) => kinds.includes(kind);
export const isHomeKind = among('home', 'house', 'flat');
/** Out in the open, and nobody's: what has buildings in it is not their home. */
export const isOpenKind = among('waterside', 'green', 'street', 'area');
/** Goes by its bare name too: "the Hook" for the Hook Tavern. */
export const isVenueKind = among('pub', 'food', 'shop', 'stay', 'club', 'gym', 'work', 'church', 'school', 'care');

/** Whether two kinds could be one place: a flat is an apartment, and either is somebody's place, but a house is no flat. */
export function kindsAgree(a: Kind, b: Kind): boolean {
  return a === b || (isHomeKind(a) && isHomeKind(b) && (a === 'home' || b === 'home'));
}
