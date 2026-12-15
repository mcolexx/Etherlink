/** Explorer-style collision naming: photo.jpg -> photo (1).jpg. Never overwrites. */

export function splitName(name: string): { base: string; ext: string } {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return { base: name, ext: "" };
  return { base: name.slice(0, dot), ext: name.slice(dot) };
}

/** Candidate name for attempt N: attempt 0 is the original name, 1 is " (1)", etc. */
export function candidateName(name: string, attempt: number): string {
  if (attempt <= 0) return name;
  const { base, ext } = splitName(name);
  return `${base} (${attempt})${ext}`;
}

/** Pick the first name for which `exists` returns false. */
export function pickAvailableName(
  name: string,
  exists: (candidate: string) => boolean,
  maxAttempts = 100_000,
): string {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const candidate = candidateName(name, attempt);
    if (!exists(candidate)) return candidate;
  }
  throw new Error(`could not find an available name for ${name}`);
}
