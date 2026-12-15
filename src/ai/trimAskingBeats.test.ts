import { describe, expect, it } from 'vitest';
import { trimAskingBeats } from './engine';
import type { Turn, TurnBeat } from '../types';

const turn = (id: string, role: Turn['role'], text: string, beats?: TurnBeat[]): Turn => ({
  id, episodeId: 'e', worldId: 'w', role, mode: null, text, ...(beats ? { beats } : {}), createdAt: Number(id)
} as Turn);

describe('trimAskingBeats', () => {
  const asked: TurnBeat = { role: 'character', speakerId: 'tam', kind: 'cast', name: 'Tam', text: '"How did you get to the barn so fast?"' };
  const ctx = {
    episode: { id: 'e' },
    turns: [
      turn('1', 'narrator', '"How did you get to the barn so fast?"', [asked]),
      turn('2', 'user', 'I ran.')
    ]
  };

  it('takes a settled question out of a person\'s line and keeps the rest', () => {
    const beats: TurnBeat[] = [
      { role: 'narrator', text: 'Tam sets the crate down.' },
      { role: 'character', speakerId: 'tam', kind: 'cast', name: 'Tam', text: '*grins* "Fine, fine. But how did you get to the barn so fast?"' }
    ];
    const out = trimAskingBeats(beats, ctx, 'I ran.');
    expect(out?.[1].text).toBe('*grins* "Fine, fine."');
    expect(out?.[0]).toBe(beats[0]);
  });

  it('changes nothing when nothing loops', () => {
    const beats: TurnBeat[] = [{ role: 'character', speakerId: 'tam', kind: 'cast', name: 'Tam', text: '"Two ales, then."' }];
    expect(trimAskingBeats(beats, ctx, 'I ran.')).toBeNull();
  });

  it('leaves narration alone', () => {
    const beats: TurnBeat[] = [{ role: 'narrator', text: '"How did you get to the barn so fast?" someone shouts.' }];
    expect(trimAskingBeats(beats, ctx, 'I ran.')).toBeNull();
  });
});
