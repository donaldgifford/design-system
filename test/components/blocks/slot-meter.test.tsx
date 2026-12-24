import { describe, expect, test } from "bun:test";
import { SlotMeter, slotText } from "@donaldgifford/design-system/blocks/slot-meter";
import { expectNoA11yViolations } from "@test/axe";
import { render, screen } from "@testing-library/react";

function cells(container: HTMLElement): string[] {
  return [...container.querySelectorAll("[data-slot=slot]")].map(
    (el) =>
      `${el.getAttribute("data-state")}${el.hasAttribute("data-reserved") ? " reserved" : ""}`,
  );
}

describe("SlotMeter", () => {
  test("draws a cell per slot, the reserved ones last, and reads as one meter", async () => {
    const { container } = render(
      <main>
        <SlotMeter
          filled={2}
          slots={4}
          reserved={1}
          reservedLabel="reserved for releases"
          label="Build slots"
        />
      </main>,
    );
    expect(cells(container)).toEqual(["filled", "filled", "free", "free reserved"]);
    const meter = screen.getByRole("meter", { name: "Build slots" });
    expect(meter).toHaveAttribute("aria-valuenow", "2");
    expect(meter).toHaveAttribute("aria-valuemax", "4");
    expect(meter).toHaveAttribute("aria-valuetext", "2 of 4 slots filled, 1 reserved for releases");
    expect(screen.getByText("2/4")).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  test("a full meter fills its reserved slot and counts what is over", () => {
    const { container } = render(
      <SlotMeter filled={3} slots={3} reserved={1} overflow={2} label="Slots" />,
    );
    expect(cells(container)).toEqual(["filled", "filled", "filled reserved"]);
    expect(screen.getByText("+2")).toHaveClass("text-warning");
    expect(screen.getByRole("meter")).toHaveAttribute(
      "aria-valuetext",
      "3 of 3 slots filled, 1 reserved, 2 over",
    );
  });

  test("figures outside the range are held to it", () => {
    const { container, rerender } = render(<SlotMeter filled={9} slots={2} label="Slots" />);
    expect(cells(container)).toEqual(["filled", "filled"]);
    expect(screen.getByRole("meter")).toHaveAttribute("aria-valuenow", "2");
    rerender(<SlotMeter filled={-1} slots={0} reserved={3} label="Slots" />);
    expect(cells(container)).toEqual([]);
    expect(screen.getByText("0/0")).toBeInTheDocument();
  });
});

describe("slotText", () => {
  test("names only what there is", () => {
    expect(slotText({ filled: 1, slots: 2 })).toBe("1 of 2 slots filled");
    expect(slotText({ filled: 2, slots: 2, overflow: 1 })).toBe("2 of 2 slots filled, 1 over");
  });
});
