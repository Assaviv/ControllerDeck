import { describe, expect, it } from 'vitest';
import { exactPieces } from './exactText';

const marks = (s: string) => exactPieces(s).flatMap((p) => ('mark' in p ? [p.mark] : []));

describe('exactPieces (09/05)', () => {
  it('leaves ordinary text alone', () => {
    const s = 'grep -n "x" ./a.ts | wc -l && echo é 日本 ✅';
    expect(exactPieces(s)).toEqual([{ text: s }]);
  });

  it('a line break is a piece of its own', () => {
    expect(exactPieces('ls\nrm -rf x')).toEqual([
      { text: 'ls' },
      { br: true },
      { text: 'rm -rf x' },
    ]);
  });

  it.each([
    ['right-to-left override', '\u202E'],
    ['isolate', '\u2066'],
    ['zero-width space', '\u200B'],
    ['zero-width joiner', '\u200D'],
    ['byte order mark', '\uFEFF'],
    ['no-break space', '\u00A0'],
    ['ideographic space', '\u3000'],
    ['line separator', '\u2028'],
    ['carriage return', '\r'],
    ['escape', '\u001B'],
    ['null', '\0'],
    ['C1 control', '\u009B'],
    ['soft hyphen', '\u00AD'],
    ['Hangul filler', '\u3164'],
    ['Braille blank', '\u2800'],
    ['variation selector', '\uFE0F'],
    ['tag character', '\u{E0041}'],
    ['private use', '\uE000'],
    ['half an emoji', '\uD83D'],
  ])('shows a %s', (_name, c) => {
    const hex = c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0');
    expect(exactPieces(`a${c}b`)).toEqual([{ text: 'a' }, { mark: `U+${hex}` }, { text: 'b' }]);
  });

  it('padding can’t push the rest out of sight', () => {
    expect(marks(`ls${' '.repeat(3000)}; rm -rf ~`)).toEqual(['3000 spaces']);
    expect(marks(`ls${'\n'.repeat(500)}rm -rf ~`)).toEqual(['500 line breaks']);
    expect(marks(`ls${'  \n'.repeat(500)}rm`)).toEqual(['500 line breaks']);
    expect(marks(`${' '.repeat(16)}deeply.indented()`)).toEqual([]);
  });

  it('keeps right-to-left words apart, so they can’t move what is around them', () => {
    expect(exactPieces('rm שלום עולם /etc')).toEqual([
      { text: 'rm ' },
      { rtl: 'שלום עולם' },
      { text: ' /etc' },
    ]);
  });

  it('loses nothing', () => {
    const s = 'a\u202Eb\nc שלום\t d\u200B';
    const back = exactPieces(s)
      .map((p) =>
        'text' in p
          ? p.text
          : 'rtl' in p
            ? p.rtl
            : 'br' in p
              ? '\n'
              : String.fromCodePoint(parseInt(p.mark.slice(2), 16)),
      )
      .join('');
    expect(back).toBe(s);
  });
});
