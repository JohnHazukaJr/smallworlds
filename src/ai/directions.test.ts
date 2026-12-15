import { describe, expect, it } from 'vitest';
import { DIRECTIONS_CAP, withDirection } from './directions';

let n = 0;
const id = () => `d${++n}`;

describe('withDirection', () => {
  it('adds the direction last, once', () => {
    const one = withDirection(undefined, 'From now on Brannoc avoids Rowan.', id, 1);
    expect(one.map((d) => d.text)).toEqual(['From now on Brannoc avoids Rowan.']);
    const again = withDirection(one, '  from now on brannoc avoids rowan. ', id, 2);
    expect(again).toHaveLength(1);
  });

  it('keeps only the newest few', () => {
    let list = withDirection(undefined, 'first', id, 0);
    for (let i = 0; i < DIRECTIONS_CAP + 1; i++) list = withDirection(list, `next ${i}`, id, i);
    expect(list).toHaveLength(DIRECTIONS_CAP);
    expect(list.map((d) => d.text)).not.toContain('first');
    expect(list.at(-1)?.text).toBe(`next ${DIRECTIONS_CAP}`);
  });

  it('ignores an empty direction', () => {
    expect(withDirection([], '   ', id, 0)).toEqual([]);
  });
});
