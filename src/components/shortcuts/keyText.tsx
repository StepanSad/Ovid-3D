// Опис із клавішами: «[Ctrl+E]», «[⋮]», «[?]» у рядку стають «ковпачками» клавіш — як у переліку довідки,
// прямим шрифтом посеред курсиву.
import React from 'react';

const KEY_MARK = /\[([^\]\n]{1,24})\]/g;

/** Частини позначки: «Ctrl+E» → ['Ctrl', 'E']; сам «+» (чи «Ctrl++») лишається однією клавішею */
export function keyParts(label: string): string[] {
  const parts = label.split('+').map((p) => p.trim());
  return parts.length > 1 && parts.every((p) => p.length > 0) ? parts : [label];
}

/** Позначити клавішу для KeyText */
export const markKey = (label: string) => `[${label}]`;

/** Той самий текст без позначок клавіш */
export function plainKeyText(text: string): string {
  return text.replace(KEY_MARK, '$1');
}

export function KeyText({ text }: { text: string }) {
  const out: React.ReactNode[] = [];
  let last = 0;
  for (const m of Array.from(text.matchAll(KEY_MARK))) {
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    out.push(
      <span key={at} className="sc-keys-inline">
        {keyParts(m[1]).map((part, i) => (
          <React.Fragment key={i}>
            {i > 0 && <span className="sc-plus">+</span>}
            <kbd className="sc-key sc-key--inline">{part}</kbd>
          </React.Fragment>
        ))}
      </span>
    );
    last = at + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out}</>;
}
