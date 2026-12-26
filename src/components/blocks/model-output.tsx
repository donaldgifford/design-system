import { cn } from "@donaldgifford/design-system/lib/utils";
import { IconSparkles } from "@tabler/icons-react";

export interface ModelOutputProps {
  /** The model that wrote the text. */
  model: string;
  /** The version of the prompt it answered. */
  promptVersion: string;
  /** The statements, each a paragraph. Plain text, never markup. */
  text: string | readonly string[];
  /** Characters kept per statement; the rest is cut with an ellipsis. */
  maxLength?: number | undefined;
  className?: string | undefined;
}

/** The characters `ModelOutput` keeps per statement unless told otherwise. */
export const modelOutputMaxLength = 2000;

/**
 * A frame around text a model wrote. It always says "model output", the
 * model and the prompt version, so the text is never mistaken for the
 * app's own words.
 *
 * It takes strings, not children, so no markup can be passed in, and it
 * drops the control characters that could make a statement display other
 * than it reads. Put it in a page or a panel, never in a table cell, a
 * tooltip or a title, where the frame would be lost.
 */
export function ModelOutput({
  model,
  promptVersion,
  text,
  maxLength = modelOutputMaxLength,
  className,
}: ModelOutputProps) {
  const statements = (typeof text === "string" ? [text] : text)
    .map(stripBidi)
    .filter((statement) => statement.trim() !== "");
  return (
    <figure
      data-slot="model-output"
      className={cn("m-0 overflow-hidden rounded-lg border border-dashed bg-muted/40", className)}
    >
      <figcaption className="flex flex-wrap items-center gap-x-2 gap-y-0.5 border-b border-dashed px-3 py-1.5 text-muted-foreground text-xs">
        <IconSparkles aria-hidden="true" className="size-3.5" />
        <span className="font-medium uppercase tracking-label">model output</span>
        <span className="wrap-anywhere min-w-0 font-mono">{model}</span>
        <span className="wrap-anywhere min-w-0 font-mono">prompt {promptVersion}</span>
      </figcaption>
      {/* min-w-0 and wrap-anywhere: an unbroken statement wraps inside the frame, never widens it. */}
      <div className="grid min-w-0 gap-2 px-3 py-2 text-sm">
        {statements.length > 0 ? (
          statements.map((statement, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: statements have no identity and may repeat
            <p key={i} className="wrap-anywhere m-0 whitespace-pre-wrap">
              {clip(statement, maxLength)}
            </p>
          ))
        ) : (
          <p className="m-0 text-muted-foreground">No statements.</p>
        )}
      </div>
    </figure>
  );
}

// LRE, RLE, PDF, LRO, RLO, LRI, RLI, FSI, PDI, LRM, RLM and ALM.
const bidiControls = /[\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c]/g;

/** Drops the bidirectional controls, which can reorder text on screen. */
export function stripBidi(text: string): string {
  return text.replace(bidiControls, "");
}

/** Cuts text to `max` UTF-16 units, the ellipsis included, without splitting a surrogate pair. */
function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const kept = text.slice(0, Math.max(0, max - 1));
  return `${kept.replace(/[\ud800-\udbff]$/, "")}…`;
}
