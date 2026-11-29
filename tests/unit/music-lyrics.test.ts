import { expect, it } from 'vitest';
import { parseLyrics } from '../../src/theme/scripts/music-lyrics';

it('holds a line across a short blank without advancing the next timestamp', () => {
  expect(parseLyrics('[00:03]A\n[00:04]\n[00:05]\n[00:07]B\n[00:07]\n[00:10]'))
    .toEqual([[0, ''], [3, 'A'], [7, 'B'], [10, '']]);
});

it('keeps an instrumental gap from its first blank, even when the last blank is brief', () => {
  expect(parseLyrics('[00:00]A\n[00:04]\n[00:10.5]\n[00:11]B'))
    .toEqual([[0, 'A'], [4, ''], [11, 'B']]);
});

it('leaves silent tracks and short intros empty until there is text', () => {
  expect(parseLyrics('[00:01]\n[00:02]')).toEqual([[0, '']]);
  expect(parseLyrics('[00:02]\n[00:02]A')).toEqual([[0, ''], [2, 'A']]);
});
