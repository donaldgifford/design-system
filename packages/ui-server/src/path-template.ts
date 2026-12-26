/**
 * Compiles a path such as "/api/v1/items/{id}/run" into a test for request
 * paths. A parameter matches one plain segment, so that the API can't decode it
 * into a different path than the one that was allowed.
 */
export function pathMatcher(template: string): (path: string) => boolean {
  const wanted = template.split("/");
  return (path) => {
    const segments = path.split("/");
    return (
      segments.length === wanted.length &&
      wanted.every((want, i) => {
        const segment = segments[i] ?? "";
        return isParameter(want) ? isPlain(segment) : segment === want;
      })
    );
  };
}

const isParameter = (segment: string) => /^\{[^{}]+\}$/.test(segment);

/** Not empty, not a dot segment, and holding no slash or backslash once decoded. */
function isPlain(segment: string): boolean {
  let decoded: string;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    return false;
  }
  return !["", ".", ".."].includes(decoded) && !/[/\\]/.test(decoded);
}
