import { SeverityCounts } from "@donaldgifford/design-system/blocks/severity-counts";
import type { Meta, StoryObj } from "@storybook/react-vite";

const meta = {
  title: "Blocks/SeverityCounts",
  component: SeverityCounts,
  args: { counts: { critical: 2, high: 1, medium: 4 } },
} satisfies Meta<typeof SeverityCounts>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** Every severity, most severe first whatever the order given. */
export const All: Story = {
  args: { counts: { unknown: 3, low: 12, medium: 4, high: 1, critical: 2 } },
};

/** All zero, with a text for it. Without `empty` nothing is rendered. */
export const Empty: Story = { args: { counts: { low: 0 }, empty: "none known" } };

/** What the app knows about the counts goes around them. */
export const Composed: Story = {
  render: () => (
    <span className="inline-flex items-center gap-1.5 text-muted-foreground text-xs">
      <SeverityCounts counts={{ critical: 2, high: 1 }} />
      remains
      <SeverityCounts counts={{ medium: 2 }} />
    </span>
  ),
};
