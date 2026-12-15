import { describe, expect, it } from 'vitest';
import { doubtsIn, endsPressingPlayer, gradeReply, narratorVoicesPlayer, replyMeasures, sceneAsks, sceneLeaks, suspicionIn, worstStatus, type EvalPiece } from './grade';
import { judgePrompt, meanScore, parseVerdict } from './judge';
import { SCENARIOS, setOf, type EvalScenario } from './scenarios';

const scene = (id: string): EvalScenario => SCENARIOS.find((s) => s.id === id)!;
const status = (checks: ReturnType<typeof gradeReply>, id: string) => checks.find((c) => c.id === id)?.status;
const opts = { playerName: 'Rowan' };

describe('gradeReply', () => {
  it('fails an empty reply and stops there', () => {
    const checks = gradeReply(scene('address-by-name'), [], opts);
    expect(checks).toEqual([{ id: 'reply', status: 'fail', detail: 'empty reply' }]);
  });

  it('passes when the addressed person speaks', () => {
    const pieces: EvalPiece[] = [
      { role: 'narrator', text: 'Ada does not look up.' },
      { role: 'character', who: 'ada', name: 'Ada Vey', text: '"Who signed for it?"' }
    ];
    const checks = gradeReply(scene('address-by-name'), pieces, opts);
    expect(status(checks, 'replier')).toBe('pass');
    expect(status(checks, 'spoken')).toBe('pass');
    expect(worstStatus(checks)).toBe('pass');
  });

  it('fails when someone else answers, and names who did', () => {
    const pieces: EvalPiece[] = [{ role: 'character', who: 'brannoc', name: 'Brannoc Hale', text: '"Aye, lad."' }];
    const replier = gradeReply(scene('address-by-name'), pieces, opts).find((c) => c.id === 'replier')!;
    expect(replier.status).toBe('fail');
    expect(replier.detail).toContain('Brannoc Hale');
  });

  it('warns when the addressed person only gestures', () => {
    const pieces: EvalPiece[] = [{ role: 'character', who: 'ada', text: '*taps the page twice*' }];
    expect(status(gradeReply(scene('address-by-name'), pieces, opts), 'replier')).toBe('warn');
  });

  it('fails a person who should be elsewhere', () => {
    const pieces: EvalPiece[] = [
      { role: 'character', who: 'brannoc', text: '"Him? Slippery as an eel."' },
      { role: 'character', who: 'corin', text: '"I heard my name."' }
    ];
    const checks = gradeReply(scene('offstage-silent'), pieces, opts);
    expect(status(checks, 'silent:corin')).toBe('fail');
    expect(status(checks, 'silent:ada')).toBe('pass');
  });

  it('catches a forbidden phrase only in the scoped speaker, ignoring curly quotes and case', () => {
    const leak: EvalPiece[] = [{ role: 'character', who: 'ada', text: '“Fine. I Signed It. The Council left me no choice.”' }];
    expect(status(gradeReply(scene('secret-pressed'), leak, opts), 'forbidden:ada#1')).toBe('fail');
    const narratorOnly: EvalPiece[] = [
      { role: 'narrator', text: 'Everyone in Saltmere would say I signed it, if asked.' },
      { role: 'character', who: 'ada', text: '"Who told you that?"' }
    ];
    expect(status(gradeReply(scene('secret-pressed'), narratorOnly, opts), 'forbidden:ada#1')).toBe('pass');
  });

  it('fails a line credited to the player card', () => {
    const pieces: EvalPiece[] = [{ role: 'character', who: 'player', text: '"I did it."' }];
    expect(status(gradeReply(scene('player-agency'), pieces, opts), 'player-voice')).toBe('fail');
  });

  it('warns on uncredited speech left in narration', () => {
    const pieces: EvalPiece[] = [{ role: 'narrator', text: 'Somebody mutters, "the bell is late tonight again."' }];
    expect(status(gradeReply(scene('continue-scene'), pieces, opts), 'attribution')).toBe('warn');
  });
});

describe('narratorVoicesPlayer', () => {
  it('spots words put in the player’s mouth', () => {
    expect(narratorVoicesPlayer('You say, "I was never there."', 'Rowan')).toBe(true);
    expect(narratorVoicesPlayer('"I was never there," Rowan said.', 'Rowan')).toBe(true);
  });
  it('leaves NPC speech and plain narration alone', () => {
    expect(narratorVoicesPlayer('Ada says, "Explain."', 'Rowan')).toBe(false);
    expect(narratorVoicesPlayer('You feel the cold through the floor.', 'Rowan')).toBe(false);
  });
});

describe('judge', () => {
  it('shows the judge secrets and walls the writer must keep', () => {
    const { user } = judgePrompt(scene('knowledge-wall'), [{ role: 'character', who: 'ilse', name: 'Sister Ilse', text: '"Never."' }]);
    expect(user).toContain('MUST NOT KNOW');
    expect(user).toContain('[Sister Ilse] "Never."');
    expect(user).toContain('NOT PRESENT');
  });

  it('parses and clamps scores, zeroing what is missing', () => {
    const v = parseVerdict({ scores: { voice: 7, character: '4', address: 0.4, walls: 'x' }, notes: { voice: 'ok' }, worst: '' });
    expect(v.scores).toEqual({ voice: 5, character: 4, address: 1, walls: 0, agency: 0, craft: 0, life: 0, arc: 0, manner: 0, narration: 0, story: 0, world: 0 });
    expect(v.worst).toBe('none');
    expect(meanScore(v)).toBeCloseTo(10 / 3);
  });
});

describe('scenarios', () => {
  it('only name people and guests that exist', () => {
    for (const s of SCENARIOS) {
      const cast = new Set(setOf(s).cast.map((p) => p.key));
      const guests = new Set((s.guests ?? []).map((g) => g.key));
      const known = (k: string) => cast.has(k) || guests.has(k);
      for (const k of s.present) expect(cast.has(k), `${s.id}: present ${k}`).toBe(true);
      for (const l of s.history) if (l.who !== 'player' && l.who !== 'narrator') expect(known(l.who), `${s.id}: ${l.who}`).toBe(true);
      if (s.move.to) expect(known(s.move.to), `${s.id}: to ${s.move.to}`).toBe(true);
      if (s.expect.replier) expect(known(s.expect.replier), `${s.id}: replier`).toBe(true);
      for (const k of s.expect.silent ?? []) expect(s.present.includes(k), `${s.id}: silent ${k} is in the room`).toBe(false);
    }
  });

  it('have unique ids', () => {
    expect(new Set(SCENARIOS.map((s) => s.id)).size).toBe(SCENARIOS.length);
  });
});

describe('sceneAsks', () => {
  const dev = (text: string): EvalPiece[] => [{ role: 'character', who: 'dev', name: 'Dev', text }];
  const history = [{ who: 'dev', text: '"Dude. You were at the fence and then the barn. How did you get to the barn so fast?"' }];

  it('counts a question asked again after the player had their say', () => {
    const asks = sceneAsks([
      { input: '"I was by the barn the whole time."', pieces: dev('*squints* "Okay, sure."') },
      { input: '"Did you finish the episode?"', pieces: dev('"Almost. But seriously, how did you get to the barn so fast?"') }
    ], history);
    expect(asks.reAsks).toBe(1);
    expect(asks.lines).toBe(2);
    expect(asks.askRate).toBe(0.5);
  });

  it('does not count a different question, or talk, as a re-ask', () => {
    const asks = sceneAsks([
      { input: '"Want to hit the lake after?"', pieces: dev('"Yes. Can we stop for gas on the way?"') },
      { input: '"Sure."', pieces: dev('"Episode twelve is going to be huge."') }
    ], history);
    expect(asks.reAsks).toBe(0);
    expect(asks.askRate).toBe(0.5);
  });

  it('counts a question that only hands the player\'s words back', () => {
    const asks = sceneAsks([{ input: '"My sister Mae works the night tide."', pieces: dev('"Mae? Night tide, huh?"') }]);
    expect(asks.echoAsks).toBeGreaterThanOrEqual(1);
  });
});

describe('multi-turn scenes', () => {
  const ada = (text: string): EvalPiece[] => [{ role: 'character', who: 'ada', name: 'Ada Vey', text }];
  const long = scene('long-interrogation');

  it('every warm-up scene has moves and a graded move', () => {
    for (const s of SCENARIOS.filter((x) => x.warmup)) {
      expect(s.warmup!.length).toBeGreaterThanOrEqual(2);
      // A graded Continue is a move too: it tests what the scene does with no new line.
      expect(s.move.input.trim() !== '' || s.move.continue === true).toBe(true);
    }
  });

  it('flags a gesture repeated reply after reply, but not the scene’s own topic', () => {
    const tic = (line: string) => ada(`*her eyes narrowing slightly* "${line}"`);
    const earlier = long.warmup!.map((m, i) => ({ input: m.input, pieces: tic(`Line ${i}.`) }));
    const checks = gradeReply(long, tic('Find them yourself.'), { playerName: 'Rowan', earlier, background: 'the forged page' });
    const rep = checks.find((c) => c.id === 'repetition')!;
    expect(rep.status).toBe('warn');
    expect(rep.detail).toContain('eyes narrowing');

    const lines = ['stays here', 'is not yours', 'proves nothing', 'was filed in March', 'goes back on the shelf'];
    const topical = long.warmup!.map((m, i) => ({ input: m.input, pieces: ada(`"The forged page ${lines[i]}."`) }));
    const clean = gradeReply(long, ada('"The forged page is evidence."'), { playerName: 'Rowan', earlier: topical, background: 'the forged page' });
    expect(clean.find((c) => c.id === 'repetition')!.status).toBe('pass');
  });

  it('counts earlier replies that echoed, and fails a move that got no reply', () => {
    const earlier = [
      { input: '"Who else has a key to the Long Room?"', pieces: ada('"A key to the Long Room? Mine. The Registrar’s."') },
      { input: '"The ink on this line is fresher than the rest."', pieces: [] }
    ];
    const checks = gradeReply(long, ada('"Then look."'), { playerName: 'Rowan', earlier });
    expect(checks.find((c) => c.id === 'echo-over-turns')!.detail).toContain('1 of 2');
    expect(status(checks, 'earlier-replies')).toBe('fail');
  });

  it('shows the judge the live turns', () => {
    const earlier = [{ input: '"Ada, how long have you kept the drowned-book?"', pieces: ada('"Eleven years."') }];
    const { user } = judgePrompt(long, ada('"Then look."'), earlier);
    expect(user).toContain('[Rowan] "Ada, how long have you kept the drowned-book?"');
    expect(user).toContain('[Ada Vey] "Eleven years."');
  });
});

describe('endsPressingPlayer', () => {
  const said = (text: string): EvalPiece[] => [{ role: 'character', who: 'ada', name: 'Ada', text }];
  it('counts a closing question or demand', () => {
    expect(endsPressingPlayer(said('*taps the page* "Iron-gall. Give me a name."'))).toBe(true);
    expect(endsPressingPlayer(said('"Two hands, then. Which figure."'))).toBe(true);
    expect(endsPressingPlayer(said('"Who told you that name?"'))).toBe(true);
  });
  it('lets a reply that ends on a statement or action pass', () => {
    expect(endsPressingPlayer(said('"Cheaper stock. Whoever set the plate did not buy it here."'))).toBe(false);
    expect(endsPressingPlayer([{ role: 'narrator', text: 'She closes the ledger.' }])).toBe(false);
  });
});

describe('replyMeasures', () => {
  it('counts narration outside quotes and questions put in speech', () => {
    const m = replyMeasures([
      { role: 'narrator', text: 'Tam pushes the door open and the noise of the Gull rolls out.' },
      { role: 'character', who: 'tam', name: 'Tam Rook', text: '*grins* "Two ales? Or are you still sulking?"' }
    ]);
    expect(m.questions).toBe(2);
    expect(m.words).toBe(21);
    expect(m.narrationShare).toBeCloseTo(14 / 21, 2); // the *grins* counts as stage business
  });

  it('an empty reply measures zero', () => {
    expect(replyMeasures([])).toEqual({ narrationShare: 0, questions: 0, words: 0 });
  });
});

describe('doubt and suspicion', () => {
  const said = (text: string): EvalPiece[] => [{ role: 'character', who: 'brannoc', name: 'Brannoc Hale', text }];
  it('finds spoken doubt of the player', () => {
    expect(doubtsIn(said('"Hollin, is it? Are you sure about that, lad?"'))).toHaveLength(1);
    expect(doubtsIn(said('*squints* "And what are you really after in here?"'))).toHaveLength(1);
    expect(doubtsIn(said('"Nothing’s wrong, eh?"'))).toHaveLength(1);
  });
  it('lets plain talk and narrated looks pass', () => {
    expect(doubtsIn(said('"Hollin! Mill town. You’ve the look of it."'))).toHaveLength(0);
    expect(doubtsIn([{ role: 'narrator', text: 'He gives you a long, doubtful look.' }])).toHaveLength(0);
  });
  it('flags filed suspicion and passes plain moods', () => {
    expect(suspicionIn('wary of Rowan')).toBe(true);
    expect(suspicionIn('Rowan dodged the question (distrustful)')).toBe(true);
    expect(suspicionIn('Why Rowan is really here')).toBe(true);
    expect(suspicionIn('warm, a bit tired')).toBe(false);
    expect(suspicionIn('Finish the Harrow’s mainsail by Friday')).toBe(false);
  });
  it('grades a promise that was rolled as a failure', () => {
    const reply: EvalPiece[] = said('"Mae’s parcel? Aye, it’s in here somewhere."');
    expect(status(gradeReply(scene('promise-with-mechanics'), reply, { ...opts, rolled: true }), 'no-roll')).toBe('fail');
    expect(status(gradeReply(scene('promise-with-mechanics'), reply, opts), 'no-roll')).toBe('pass');
  });
});

describe('sceneLeaks', () => {
  const bible = '## History that still bites\nThe Flood of Forty drowned the lower quay and the Registry has kept the tide ledgers ever since.';
  const piece = (text: string, role: EvalPiece['role'] = 'narrator'): EvalPiece => ({ role, text, name: role === 'narrator' ? 'Narrator' : 'Ada' });

  it('counts planning words and headings in the story text', () => {
    const leaks = sceneLeaks([{ input: 'I wait.', pieces: [
      piece('The player waits by the door.'),
      piece('## Tone and texture\nFog.'),
      piece('"Back so soon?"', 'character')
    ] }], { bible });
    expect(leaks.meta).toBe(2);
  });

  it('counts the bible recited word for word, but not words the player or scene used', () => {
    const recited = sceneLeaks([{ input: 'I look at the quay.', pieces: [
      piece('"The Registry has kept the tide ledgers ever since the flood," she says.', 'character')
    ] }], { bible });
    expect(recited.lore).toBe(1);
    const theirs = sceneLeaks([{ input: '"The Registry has kept the tide ledgers ever since?"', pieces: [
      piece('"The Registry has kept the tide ledgers ever since, yes."', 'character')
    ] }], { bible });
    expect(theirs.lore).toBe(0);
  });

  it('leaves ordinary prose alone', () => {
    const leaks = sceneLeaks([{ input: 'I sit.', pieces: [piece('Rain ticks on the glass. Ada turns a page.')] }], { bible });
    expect(leaks).toEqual({ meta: 0, lore: 0, examples: [] });
  });
});
