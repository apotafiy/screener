import { describe, expect, it } from 'vitest';
import { matchList, normalizeKeywords } from './matcher';

const meta = { title: 'Minecraft Hardcore Survival', channel: 'GamerDude' };

describe('normalizeKeywords', () => {
  it('lowercases, trims, deduplicates, preserves order, and drops empties', () => {
    const cases: Array<[string[], string[]]> = [
      [[' Minecraft ', 'minecraft', 'GAMEPLAY', '', '  '], ['minecraft', 'gameplay']],
      [['B', 'a', 'b'], ['b', 'a']],
      [[], []],
    ];
    for (const [input, expected] of cases) {
      expect(normalizeKeywords(input), JSON.stringify(input)).toEqual(expected);
    }
  });
});

describe('matchList', () => {
  it('matches title, channel, and channel: entries and returns the matched entry', () => {
    const cases: Array<[string[], string]> = [
      [['minecraft'], 'minecraft'],
      [['MINECRAFT'], 'MINECRAFT'],
      [['MiNeCrAfT'], 'MiNeCrAfT'],
      [['gamerdude'], 'gamerdude'],
      [['channel:GamerDude'], 'channel:GamerDude'],
      [['foo', 'Minecraft'], 'Minecraft'],
    ];
    for (const [list, entry] of cases) {
      expect(matchList(list, meta), JSON.stringify(list)).toEqual({ matched: true, entry });
    }
  });

  it('does not match mismatches, whitespace entries, or an empty list', () => {
    const lists = [['channel:minecraft'], ['', '   ', 'nonexistent'], ['cooking', 'vlogs'], []];
    for (const list of lists) {
      expect(matchList(list, meta).matched, JSON.stringify(list)).toBe(false);
    }
  });
});
