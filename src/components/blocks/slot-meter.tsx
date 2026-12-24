import { cn } from "@donaldgifford/design-system/lib/utils";

interface SlotFigures {
  /** Slots in use. */
  filled: number;
  /** Every slot, the reserved ones included. */
  slots: number;
  /** Of `slots`, how many are held back for something; they are drawn last. */
  reserved?: number | undefined;
  /** What `reserved` is called in words: "reserved for routine". */
  reservedLabel?: string | undefined;
  /** How many are waiting beyond the slots. */
  overflow?: number | undefined;
}

export interface SlotMeterProps extends SlotFigures {
  /** The accessible name: what the slots are for. */
  label: string;
  className?: string | undefined;
}

/** The meter's reading in words: "3 of 5 slots filled, 1 reserved, 2 over". */
export function slotText({
  filled,
  slots,
  reserved = 0,
  reservedLabel = "reserved",
  overflow = 0,
}: SlotFigures): string {
  const parts = [`${filled} of ${slots} slots filled`];
  if (reserved > 0) parts.push(`${reserved} ${reservedLabel}`);
  if (overflow > 0) parts.push(`${overflow} over`);
  return parts.join(", ");
}

/** A whole number from 0 to `max`. */
function whole(n: number, max = Number.POSITIVE_INFINITY): number {
  return Math.max(0, Math.min(max, Math.floor(n)));
}

/**
 * A small number of slots, one cell each: filled, free, and dashed for
 * the reserved ones at the end. The figure after the cells reads `3/5`,
 * with `+2` when more are waiting than fit. For a percentage use
 * `Meter`; for progress towards an end use `ProgressBar`.
 */
export function SlotMeter({
  filled,
  slots,
  reserved = 0,
  reservedLabel,
  overflow = 0,
  label,
  className,
}: SlotMeterProps) {
  const total = whole(slots);
  const used = whole(filled, total);
  const held = whole(reserved, total);
  const over = whole(overflow);
  return (
    <div data-slot="slot-meter" className={cn("flex items-center gap-2", className)}>
      {/* biome-ignore lint/a11y/useSemanticElements: a native meter cannot draw cells */}
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={used}
        aria-valuetext={slotText({
          filled: used,
          slots: total,
          reserved: held,
          reservedLabel,
          overflow: over,
        })}
        className="flex flex-wrap items-center gap-0.5"
      >
        {Array.from({ length: total }, (_, i) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: a slot is its position
            key={i}
            data-slot="slot"
            data-state={i < used ? "filled" : "free"}
            data-reserved={i >= total - held ? "" : undefined}
            className={cn(
              "size-2.5 rounded-xs border data-reserved:border-dashed",
              i < used ? "border-info bg-info" : "border-border-strong",
            )}
          />
        ))}
      </div>
      <span aria-hidden="true" className="font-mono text-xs tabular-nums">
        {used}/{total}
        {over > 0 ? <span className="ml-1 text-warning">+{over}</span> : null}
      </span>
    </div>
  );
}
