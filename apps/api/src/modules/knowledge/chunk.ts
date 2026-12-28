const MAX_CHARACTERS = 1_200;
/** Repeated from the previous part when a long paragraph is cut, so no sentence loses its context. */
const OVERLAP = 150;

function cut(paragraph: string): string[] {
  const parts: string[] = [];
  let rest = paragraph;
  while (rest.length > MAX_CHARACTERS) {
    const window = rest.slice(0, MAX_CHARACTERS);
    const sentence = Math.max(...['. ', '? ', '! ', '\n'].map((end) => window.lastIndexOf(end)));
    const end = sentence > MAX_CHARACTERS / 2 ? sentence + 1 : window.lastIndexOf(' ');
    const at = end > MAX_CHARACTERS / 2 ? end : MAX_CHARACTERS;
    parts.push(rest.slice(0, at).trim());
    const back = rest.indexOf(' ', at - OVERLAP);
    rest = rest.slice(back > 0 && back < at ? back : at).trim();
  }
  return [...parts, rest];
}

/** Splits text into parts of a similar size, at paragraphs where possible. */
export function toChunks(text: string): string[] {
  const chunks: string[] = [];
  let current = '';
  for (const paragraph of text.split(/\n\s*\n/).flatMap((p) => cut(p.trim()))) {
    if (!paragraph) continue;
    if (current && current.length + paragraph.length + 2 > MAX_CHARACTERS) {
      chunks.push(current);
      current = '';
    }
    current = current ? `${current}\n\n${paragraph}` : paragraph;
  }
  return current ? [...chunks, current] : chunks;
}
