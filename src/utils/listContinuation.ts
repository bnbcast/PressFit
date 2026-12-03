export interface ParsedListPrefix {
  indent: string;
  markerRaw: string;
  nextMarker: string;
  fullPrefix: string;
  body: string;
}

export function parseListPrefix(line: string): ParsedListPrefix | null {
  // 1. Decimal number: "1. ", "01. ", "2) "
  const numMatch = /^([ \t]*)(\d+)([.)])([ \t]+)(.*)$/.exec(line);
  if (numMatch) {
    const [, indent, numStr, delim, space, body] = numMatch;
    const nextNum = Number(numStr) + 1;
    const padded =
      numStr.length > 1 && numStr.startsWith('0')
        ? String(nextNum).padStart(numStr.length, '0')
        : String(nextNum);
    return {
      indent,
      markerRaw: `${numStr}${delim}`,
      nextMarker: `${indent}${padded}${delim}${space}`,
      fullPrefix: `${indent}${numStr}${delim}${space}`,
      body,
    };
  }

  // 2. Parenthesized decimal: "(1) "
  const parenNumMatch = /^([ \t]*)\((\d+)\)([ \t]+)(.*)$/.exec(line);
  if (parenNumMatch) {
    const [, indent, numStr, space, body] = parenNumMatch;
    const nextNum = Number(numStr) + 1;
    return {
      indent,
      markerRaw: `(${numStr})`,
      nextMarker: `${indent}(${nextNum})${space}`,
      fullPrefix: `${indent}(${numStr})${space}`,
      body,
    };
  }

  // 3. Single letter: "a. ", "A) "
  const alphaMatch = /^([ \t]*)([a-yA-Y])([.)])([ \t]+)(.*)$/.exec(line);
  if (alphaMatch) {
    const [, indent, ch, delim, space, body] = alphaMatch;
    const nextCh = String.fromCharCode(ch.charCodeAt(0) + 1);
    return {
      indent,
      markerRaw: `${ch}${delim}`,
      nextMarker: `${indent}${nextCh}${delim}${space}`,
      fullPrefix: `${indent}${ch}${delim}${space}`,
      body,
    };
  }

  // 4. Parenthesized letter: "(a) ", "(A) "
  const parenAlphaMatch = /^([ \t]*)\(([a-yA-Y])\)([ \t]+)(.*)$/.exec(line);
  if (parenAlphaMatch) {
    const [, indent, ch, space, body] = parenAlphaMatch;
    const nextCh = String.fromCharCode(ch.charCodeAt(0) + 1);
    return {
      indent,
      markerRaw: `(${ch})`,
      nextMarker: `${indent}(${nextCh})${space}`,
      fullPrefix: `${indent}(${ch})${space}`,
      body,
    };
  }

  // 5. Bullets: "- ", "* ", "• ", "◦ ", "▪ "
  const bulletMatch = /^([ \t]*)([•◦▪▸\-*])([ \t]+)(.*)$/.exec(line);
  if (bulletMatch) {
    const [, indent, sym, space, body] = bulletMatch;
    return {
      indent,
      markerRaw: sym,
      nextMarker: `${indent}${sym}${space}`,
      fullPrefix: `${indent}${sym}${space}`,
      body,
    };
  }

  return null;
}

export interface ListEnterResult {
  handled: boolean;
  nextValue: string;
  nextCursor: number;
}

export function computeEnterListContinuation(
  value: string,
  selectionStart: number,
  selectionEnd: number
): ListEnterResult {
  const before = value.slice(0, selectionStart);
  const after = value.slice(selectionEnd);
  const lineStartIdx = before.lastIndexOf('\n') + 1;
  const lineUpToCursor = before.slice(lineStartIdx);
  const nextNewlineInAfter = after.indexOf('\n');
  const restOfLine = nextNewlineInAfter === -1 ? after : after.slice(0, nextNewlineInAfter);
  const fullCurrentLine = lineUpToCursor + restOfLine;

  const parsed = parseListPrefix(fullCurrentLine);
  if (!parsed) {
    return { handled: false, nextValue: value, nextCursor: selectionStart };
  }

  // If cursor is inside the prefix itself before text, let normal Enter occur
  if (lineUpToCursor.length < parsed.fullPrefix.length && parsed.body.trim().length > 0) {
    return { handled: false, nextValue: value, nextCursor: selectionStart };
  }

  // Pressing Enter on an empty list item exits the list cleanly (Google Docs style)
  if (parsed.body.trim().length === 0 && restOfLine.trim().length === 0) {
    const lineEndIdx =
      nextNewlineInAfter === -1 ? value.length : selectionEnd + nextNewlineInAfter;
    const nextValue = value.slice(0, lineStartIdx) + value.slice(lineEndIdx);
    return {
      handled: true,
      nextValue,
      nextCursor: lineStartIdx,
    };
  }

  const insertion = `\n${parsed.nextMarker}`;
  const nextValue = before + insertion + after;
  const nextCursor = selectionStart + insertion.length;
  return {
    handled: true,
    nextValue,
    nextCursor,
  };
}

export function suggestNextListLinePrefix(text: string): string {
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    const parsed = parseListPrefix(lines[i]);
    return parsed ? parsed.nextMarker : '';
  }
  return '';
}
