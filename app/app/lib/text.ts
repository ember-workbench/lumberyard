// Texts for the screen: a cut that does not break a character.

/** `text`, or its first `max` UTF-16 units and `…`. A character of two units is not cut in half. */
export function cut(text: string, max: number): string {
  if (text.length <= max) return text
  return `${text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '')}…`
}

/** The first letters of the first two words of a name, in upper case. */
export function initialsOf(name: string): string {
  const letters = name.split(/\s+/).flatMap(word => [...word].slice(0, 1))
  return letters.slice(0, 2).join('').toUpperCase()
}
