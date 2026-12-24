import { cn } from "@donaldgifford/design-system/lib/utils";

/**
 * The severities that are counted, most severe first, with the letter
 * each is written as and its status token.
 */
export const SEVERITIES = [
  { key: "critical", letter: "C", tone: "text-destructive" },
  { key: "high", letter: "H", tone: "text-warning" },
  { key: "medium", letter: "M", tone: "text-info" },
  { key: "low", letter: "L", tone: "text-muted-foreground" },
  { key: "unknown", letter: "U", tone: "text-muted-foreground" },
] as const;

export type CountedSeverity = (typeof SEVERITIES)[number]["key"];

/** A count per severity; an absent one is zero. */
export type SeverityTally = Partial<Record<CountedSeverity, number>>;

/** The severities with a count above zero, most severe first. */
function present(counts: SeverityTally) {
  return SEVERITIES.map((severity) => ({ ...severity, count: counts[severity.key] ?? 0 })).filter(
    ({ count }) => count > 0,
  );
}

/** Counts as letters, "2C 1H", and as words, "2 critical, 1 high". Both are empty when all are zero. */
export function tally(counts: SeverityTally): { short: string; long: string } {
  const shown = present(counts);
  return {
    short: shown.map(({ count, letter }) => `${count}${letter}`).join(" "),
    long: shown.map(({ count, key }) => `${count} ${key}`).join(", "),
  };
}

export interface SeverityCountsProps {
  /** Zero and absent severities are left out. */
  counts: SeverityTally;
  /** Shown when every count is zero; omitted, nothing is rendered. */
  empty?: string | undefined;
  className?: string | undefined;
}

/**
 * Counts by severity on one line, for a table cell or a figure:
 * `2C 1H 4M`. The letter carries the severity, so it never rests on
 * color alone, and a screen reader hears "2 critical, 1 high, 4 medium".
 */
export function SeverityCounts({ counts, empty, className }: SeverityCountsProps) {
  const shown = present(counts);
  if (shown.length === 0) {
    return empty ? (
      <span
        data-slot="severity-counts"
        className={cn("font-mono text-muted-foreground text-xs", className)}
      >
        {empty}
      </span>
    ) : null;
  }
  return (
    <span
      data-slot="severity-counts"
      className={cn("inline-flex items-center gap-1.5 font-mono text-xs tabular-nums", className)}
    >
      <span className="sr-only">{tally(counts).long}</span>
      {shown.map(({ key, letter, tone, count }) => (
        <span key={key} aria-hidden="true" data-severity={key} className={tone}>
          {count}
          {letter}
        </span>
      ))}
    </span>
  );
}
