// Splits a text so that it can be shown as exactly what it is (09/05): what is approved must
// not look like something else.

/** Plain text, a visible stand-in for something that can't be seen, a line break, or a
 * right-to-left word (which must not move what stands around it). */
export type Piece = { text: string } | { mark: string } | { br: true } | { rtl: string };

const RTL =
  '[\\u0590-\\u08FF\\uFB1D-\\uFDFF\\uFE70-\\uFEFE\\u{10800}-\\u{10FFF}\\u{1E800}-\\u{1EFFF}]';
const PARTS = new RegExp(
  [
    // Padding that would push the rest out of sight.
    '(?<lines>(?:[ \\t]*\\n){6,})',
    '(?<spaces>[ \\t]{40,})',
    '(?<br>\\n)',
    // Control and direction characters, invisible ones, odd spaces, unassigned code points.
    '(?<hidden>(?![ \\t])[\\p{Cc}\\p{Cf}\\p{Cn}\\p{Co}\\p{Cs}\\p{Default_Ignorable_Code_Point}\\s\\u2800])',
    `(?<rtl>${RTL}+(?: +${RTL}+)*)`,
  ].join('|'),
  'gu',
);

const code = (c: string) => `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;

export function exactPieces(s: string): Piece[] {
  const out: Piece[] = [];
  let at = 0;
  for (const m of s.matchAll(PARTS)) {
    if (m.index > at) out.push({ text: s.slice(at, m.index) });
    at = m.index + m[0].length;
    const g = m.groups!;
    if (g.lines) out.push({ mark: `${g.lines.split('\n').length - 1} line breaks` }, { br: true });
    else if (g.spaces) out.push({ mark: `${g.spaces.length} spaces` });
    else if (g.br) out.push({ br: true });
    else if (g.hidden) out.push({ mark: code(g.hidden) });
    else out.push({ rtl: m[0] });
  }
  if (at < s.length) out.push({ text: s.slice(at) });
  return out;
}
