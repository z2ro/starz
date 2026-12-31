import {describe, expect, it} from 'vitest';
import {SPRITES, TONES} from '../frontend/src/universe/ResearchSprite';

describe('sprites of 16×16', () => {
  it.each(Object.entries(SPRITES))('%s has 256 known letters', (_, cells) => {
    expect(cells).toHaveLength(256);
    expect([...cells].filter(letter=>!['.','d','l',...Object.keys(TONES)].includes(letter))).toEqual([]);
  });
  it('has no two that are the same', () => { expect(new Set(Object.values(SPRITES)).size).toBe(Object.keys(SPRITES).length); });
});
