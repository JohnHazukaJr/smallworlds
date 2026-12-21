import { adultLooksShape } from '../looks';

/**
 * The one shape every character draft fills, whether they start from a line or a half-written
 * sheet. Each hint says what the story does with the field, because the scene writer reads it.
 */
export interface SheetShapeOpts {
  /**
   * 'yes' for someone known to be an adult in an adult world, 'if-adult' when their age is the
   * model's to choose, 'no' for everyone else. The code drops those parts for anyone who reads
   * as under 18 whatever this says (intimateAllowed).
   */
  adult: 'yes' | 'if-adult' | 'no';
  importance?: boolean;
  ties?: boolean;
}

const INTIMACY =
  '"intimacy": "<their love and sex life in plain words: who they are drawn to, how they flirt, what they like in bed and what they don\'t, how experienced or shy they are>"';

const onlyAdult = (shape: string) => shape.replace(/>"/g, ', only for an adult aged 18 or over, else empty>"');

export function characterSheetShape(opts: SheetShapeOpts): string {
  const adultPart = (shape: string) => (opts.adult === 'no' ? '' : opts.adult === 'yes' ? shape : onlyAdult(shape));
  return '{"name": string, "role": "<what they do · who they are to the protagonist>", "age": "<their age in years>", "pronouns": "<she/her, he/him>", ' +
    '"appearance": "<what you would notice first, one plain sentence>", ' +
    '"looks":{"face":"<features>","hair":"<color, length, style>","body":"<build and height>",' +
    '"clothing":"<what someone like them wears on an ordinary day>","details":"<scars, tattoos, jewellery, glasses, or empty>","senses":"<voice and scent, or empty>"' +
    adultPart(adultLooksShape()) + '}, ' +
    '"summary": "<2-4 plain sentences: what their days are like, what they are like to be around, how things stand with the protagonist>", ' +
    '"backstory": "<where they come from, 1-3 plain sentences>", ' +
    '"traits": "<a few plain words, with something people like about them and something that gets on people\'s nerves>", ' +
    '"speechStyle": "<how you would know it is them with your eyes shut: what they go on about, how blunt, kind, or funny they are, words they overuse. It sounds their age>", ' +
    '"exampleLines": [<4 lines they would say out loud on an ordinary day, each in a different mood: joking, annoyed, asking for something, talking about their own stuff>], ' +
    '"desires": "<what they want in their own life>", ' +
    '"lifeNow": "<2-3 small things going on lately that they would bring up: work, school, a worry, news they heard, a hobby>", ' +
    '"mannerisms": "<one small habit, or empty: most people have none worth noting>", ' +
    '"fears": "<or empty>", "flaws": "<an everyday fault, or empty>", ' +
    '"secrets": "<only when the author\'s idea gives them one, else empty>", ' +
    '"mustNotKnow": "<facts of the plot they must not know yet, or empty>", ' +
    '"anchors": [<2-3 things they would never do, or always do>], ' +
    (opts.adult === 'no' ? '' : `${adultPart(INTIMACY)}, `) +
    (opts.importance ? '"importance": "<lead: carries the story | regular: around when the place fits | occasional: when the moment needs them | background: only when called on>", ' : '') +
    '"state":{"goal":"<what they are up to as the story opens>","emotion":"<mood>","location":"<where they are>","condition":"<physical or social condition, or empty>"}' +
    (opts.ties
      ? ', "relationships":[{"targetName":"<exact name from Other cast>","kind":"friend|ex|family|coworker|rival|…","note":"<one line: how they know each other and how it is between them>"}]'
      : '') + '}';
}

/** What the draft reads besides the sheet, so no two people in a world come out alike. */
export const SHEET_RULE =
  'This is one real person, not a type. Everything the author says about them stays true, in the author\'s words where they fit. ' +
  'Read the other people\'s lines: this person must not sound like any of them.';
