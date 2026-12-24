import { describe, expect, test } from "bun:test";
import {
  ModelOutput,
  modelOutputMaxLength,
  stripBidi,
} from "@donaldgifford/design-system/blocks/model-output";
import { expectNoA11yViolations } from "@test/axe";
import { render, screen } from "@testing-library/react";

const base = { model: "example-8b", promptVersion: "v3" };

function statements(container: HTMLElement): (string | null)[] {
  return [...container.querySelectorAll("figure p")].map((p) => p.textContent);
}

describe("ModelOutput", () => {
  test("frames each statement and names the model and the prompt", async () => {
    const { container } = render(
      <main>
        <ModelOutput {...base} text={["First.", "Second."]} />
      </main>,
    );
    const caption = container.querySelector("figure > figcaption");
    expect(caption).toHaveTextContent("model output");
    expect(caption).toHaveTextContent("example-8b");
    expect(caption).toHaveTextContent("prompt v3");
    expect(statements(container)).toEqual(["First.", "Second."]);
    await expectNoA11yViolations(container);
  });

  test("markup in a statement stays text", () => {
    const hostile = '<img src=x onerror="alert(1)"><a href="//x">y</a>';
    const { container } = render(<ModelOutput {...base} text={hostile} />);
    expect(statements(container)).toEqual([hostile]);
    expect(container.querySelector("img, a")).toBeNull();
  });

  test("drops every bidirectional control", () => {
    const controls = "\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069\u200e\u200f\u061c";
    expect(stripBidi(`a${controls}b`)).toBe("ab");
    const { container } = render(<ModelOutput {...base} text={`safe\u202eelif`} />);
    expect(statements(container)).toEqual(["safeelif"]);
  });

  test("cuts a long statement at maxLength, the ellipsis included", () => {
    const { container, rerender } = render(
      <ModelOutput {...base} text={"x".repeat(50)} maxLength={10} />,
    );
    expect(statements(container)).toEqual([`${"x".repeat(9)}…`]);
    rerender(<ModelOutput {...base} text={"x".repeat(10)} maxLength={10} />);
    expect(statements(container)).toEqual(["x".repeat(10)]);
    rerender(<ModelOutput {...base} text={"x".repeat(modelOutputMaxLength + 1)} />);
    expect(statements(container)[0]).toHaveLength(modelOutputMaxLength);
  });

  test("a cut never leaves half an emoji", () => {
    const { container } = render(<ModelOutput {...base} text="ab😀cdef" maxLength={4} />);
    expect(statements(container)).toEqual(["ab…"]);
  });

  test("says so when there is nothing, blank or only controls", () => {
    const { rerender } = render(<ModelOutput {...base} text={[]} />);
    expect(screen.getByText("No statements.")).toBeInTheDocument();
    rerender(<ModelOutput {...base} text={[" ", "\u202e"]} />);
    expect(screen.getByText("No statements.")).toBeInTheDocument();
  });
});
