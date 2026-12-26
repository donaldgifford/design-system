import { describe, expect, test } from "bun:test";
import {
  SEVERITIES,
  SeverityCounts,
  tally,
} from "@donaldgifford/design-system/blocks/severity-counts";
import { expectNoA11yViolations } from "@test/axe";
import { render, screen } from "@testing-library/react";

describe("tally", () => {
  test("is most severe first and skips zero and absent counts", () => {
    expect(tally({ unknown: 1, medium: 4, low: 0, critical: 2 })).toEqual({
      short: "2C 4M 1U",
      long: "2 critical, 4 medium, 1 unknown",
    });
    expect(tally({ high: 0 })).toEqual({ short: "", long: "" });
  });
});

describe("SeverityCounts", () => {
  test("shows letters and speaks words", async () => {
    const { container } = render(
      <main>
        <SeverityCounts counts={{ medium: 4, critical: 2, high: 1, low: 0 }} />
      </main>,
    );
    const shown = [...container.querySelectorAll("[data-severity]")];
    expect(shown.map((el) => el.textContent)).toEqual(["2C", "1H", "4M"]);
    for (const el of shown) expect(el).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("2 critical, 1 high, 4 medium")).toHaveClass("sr-only");
    await expectNoA11yViolations(container);
  });

  test("each severity takes its own status token", () => {
    const { container } = render(
      <SeverityCounts counts={{ critical: 1, high: 1, medium: 1, low: 1, unknown: 1 }} />,
    );
    for (const { key, tone } of SEVERITIES) {
      expect(container.querySelector(`[data-severity=${key}]`)).toHaveClass(tone);
    }
  });

  test("all zero renders the empty text, or nothing", () => {
    const { container, rerender } = render(<SeverityCounts counts={{}} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<SeverityCounts counts={{ low: 0 }} empty="none known" />);
    expect(container).toHaveTextContent("none known");
  });
});
