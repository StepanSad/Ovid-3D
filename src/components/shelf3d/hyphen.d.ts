// Типи для бібліотеки переносів `hyphen` (вона не постачає власних .d.ts).
// Поклади файл у src/ (наприклад src/hyphen.d.ts) і встанови пакет: npm i hyphen
declare module 'hyphen/uk' {
  export function hyphenateSync(text: string, options?: { hyphenChar?: string; minWordLength?: number }): string;
}
declare module 'hyphen/en-us' {
  export function hyphenateSync(text: string, options?: { hyphenChar?: string; minWordLength?: number }): string;
}
