/** Length of the next complete phrase to synthesize. Keep an unfinished word for the next delta. */
export function speechPhraseLength(text: string): number {
  const sentence = /[.!?]+["'”’)\]]*(?=\s)|[।॥。！？]+/u.exec(text);
  if (sentence && sentence.index < 120) return sentence.index + sentence[0].length;
  if (text.length < 120) return 0;
  const prefix = text.slice(0, 120);
  const boundary = prefix.search(/\s+\S*$/u);
  if (boundary > 0) return boundary + 1;
  const nextBoundary = text.slice(120).search(/\s|[。！？।॥]/u);
  return nextBoundary < 0 ? 0 : 121 + nextBoundary;
}
