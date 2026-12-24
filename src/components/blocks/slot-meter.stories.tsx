import { SlotMeter } from "@donaldgifford/design-system/blocks/slot-meter";
import type { Meta, StoryObj } from "@storybook/react-vite";

const meta = {
  title: "Blocks/SlotMeter",
  component: SlotMeter,
  args: { filled: 3, slots: 5, label: "Build slots" },
} satisfies Meta<typeof SlotMeter>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** The last slot is held back; `reservedLabel` says for what, to a screen reader. */
export const Reserved: Story = {
  args: { filled: 2, reserved: 1, reservedLabel: "reserved for releases" },
};

/** Every slot is taken and two more are waiting. */
export const Overflow: Story = { args: { filled: 5, overflow: 2 } };

export const Free: Story = { args: { filled: 0 } };
