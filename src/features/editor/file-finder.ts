export interface BufferLineMatch {
  line: number;
  column: number;
  length: number;
  text: string;
}

function queryTerms(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

/** Every term must appear in the path. Filename matches rank first. */
export function matchProjectFiles(
  files: string[],
  query: string,
  limit = 80,
): { items: string[]; total: number } {
  const terms = queryTerms(query);
  if (terms.length === 0)
    return { items: files.slice(0, limit), total: files.length };
  const matched = files.filter((path) => {
    const lower = path.toLowerCase();
    return terms.every((term) => lower.includes(term));
  });
  const isNameMatch = (path: string) => {
    const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
    return terms.every((term) => name.includes(term));
  };
  const ranked = [
    ...matched.filter(isNameMatch),
    ...matched.filter((path) => !isNameMatch(path)),
  ];
  return { items: ranked.slice(0, limit), total: matched.length };
}

export interface TextMatchOptions {
  caseSensitive?: boolean;
  wholeWord?: boolean;
}

const asciiLower = (text: string) =>
  text.replace(/[A-Z]/g, (c) => c.toLowerCase());
const isWordChar = (ch: string | undefined) =>
  !!ch && /[\p{L}\p{N}_]/u.test(ch);

/** Literal match start offsets. Mirrors search.rs `find_line_matches`. */
function findMatches(line: string, query: string, options: TextMatchOptions) {
  if (!query) return [];
  const fold = options.caseSensitive ? (s: string) => s : asciiLower;
  const haystack = fold(line);
  const needle = fold(query);
  const starts: number[] = [];
  let from = 0;
  for (let found = haystack.indexOf(needle); found >= 0; ) {
    const end = found + needle.length;
    if (
      !options.wholeWord ||
      (!isWordChar(line[found - 1]) && !isWordChar(line[end]))
    ) {
      starts.push(found);
    }
    from = end;
    found = haystack.indexOf(needle, from);
  }
  return starts;
}

export function matchBufferLines(
  content: string,
  query: string,
  options: TextMatchOptions = {},
  limit = 200,
): { items: BufferLineMatch[]; total: number } {
  const matches: BufferLineMatch[] = [];
  content.split(/\r?\n/).forEach((text, index) => {
    for (const start of findMatches(text, query, options)) {
      matches.push({
        line: index + 1,
        column: start + 1,
        length: query.length,
        text,
      });
    }
  });
  return { items: matches.slice(0, limit), total: matches.length };
}

/** Replaces every literal match, keeping each line's original line ending. */
export function replaceInText(
  content: string,
  query: string,
  replacement: string,
  options: TextMatchOptions = {},
): { content: string; count: number } {
  let count = 0;
  const next = content.split(/(\r?\n)/).map((part, index) => {
    if (index % 2 === 1) return part;
    let out = "";
    let last = 0;
    for (const start of findMatches(part, query, options)) {
      out += part.slice(last, start) + replacement;
      last = start + query.length;
      count += 1;
    }
    return out + part.slice(last);
  });
  return { content: next.join(""), count };
}
