import { expect, it } from 'vitest';
import { parseLyrics } from '../../src/theme/scripts/music-lyrics';

it('ignores blank timestamps between lines, at the same timestamp, and in the outro', () => {
  expect(parseLyrics('[00:03]A\n[00:04]\n[00:05]\n[00:07]B\n[00:07]\n[00:10]'))
    .toEqual([[0, 'A'], [7, 'B']]);
});

it('holds the previous lyric throughout a long instrumental break', () => {
  expect(parseLyrics('[00:00]A\n[00:04]\n[01:10.5]\n[01:11]B'))
    .toEqual([[0, 'A'], [71, 'B']]);
});

it('shows the earliest nonempty line from the start and leaves lyricless tracks empty', () => {
  expect(parseLyrics('[00:01]\n[00:02]')).toEqual([]);
  expect(parseLyrics('[00:20]B\n[00:02]\n[00:09]A')).toEqual([[0, 'A'], [20, 'B']]);
});
