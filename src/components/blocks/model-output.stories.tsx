import { ModelOutput } from "@donaldgifford/design-system/blocks/model-output";
import type { Meta, StoryObj } from "@storybook/react-vite";

const meta = {
  title: "Blocks/ModelOutput",
  component: ModelOutput,
  args: {
    model: "example-8b",
    promptVersion: "v3",
    text: [
      "The public API is unchanged; the release only touches the retry logic.",
      "Callers that set a custom timeout should check it is still long enough.",
    ],
  },
  decorators: [
    (Story) => (
      <div className="max-w-xl">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ModelOutput>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Each statement is a paragraph. */
export const Default: Story = {};

/** Line breaks in a statement are kept. */
export const LineBreaks: Story = {
  args: { text: "Two things to check:\n- the timeout\n- the retry count" },
};

/** Markup is shown as the text it is, and an unbroken word wraps inside the frame. */
export const Hostile: Story = {
  args: { text: ["<img src=x onerror=alert(1)> **not bold**", "x".repeat(250)] },
};

/** A statement over `maxLength` is cut. */
export const Clipped: Story = { args: { maxLength: 40 } };

export const NoStatements: Story = { args: { text: [] } };
