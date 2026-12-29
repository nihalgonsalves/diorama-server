import { cva, cx } from "#styled-system/css";
import type { SystemStyleObject } from "#styled-system/types";

import { raising } from "./turning.ts";

export type Side = "top" | "bottom" | "left" | "right";

const edge = cva({
  base: {
    position: "absolute",
    borderWidth: "thick",
    borderStyle: "solid",
    borderColor: "paper-ink",
    backgroundColor: "[inherit]",
    pointerEvents: "none",
  },
  variants: {
    side: {
      top: {
        insetInline: "[-2px]",
        top: "[-2px]",
        height: "[var(--depth)]",
        // Seen almost from the side, where a thinner line breaks up into dots.
        borderBottomWidth: "[4px]",
        transformOrigin: "[50% 0]",
        transform: "[rotateX(-90deg) scaleY(var(--raised))]",
      },
      bottom: {
        insetInline: "[-2px]",
        top: "[calc(100% + 2px)]",
        height: "[var(--depth)]",
        transformOrigin: "[50% 0]",
        transform: "[rotateX(-90deg) scaleY(var(--raised))]",
        backgroundImage: "[linear-gradient({colors.paper-shade}, {colors.paper-shade})]",
      },
      left: {
        insetBlock: "[-2px]",
        left: "[-2px]",
        width: "[var(--depth)]",
        transformOrigin: "[0 50%]",
        transform: "[rotateY(90deg) scaleX(var(--raised))]",
        backgroundImage: "[linear-gradient({colors.paper-shade}, {colors.paper-shade})]",
      },
      right: {
        insetBlock: "[-2px]",
        left: "[calc(100% + 2px)]",
        width: "[var(--depth)]",
        transformOrigin: "[0 50%]",
        transform: "[rotateY(90deg) scaleX(var(--raised))]",
        backgroundImage: "[linear-gradient({colors.paper-shade-deep}, {colors.paper-shade-deep})]",
      },
    } satisfies Record<Side, SystemStyleObject>,
    depth: { page: { "--depth": "0.75rem" }, desk: { "--depth": "1.25rem" } },
    isRaised: { true: { "--raised": "1" }, false: { "--raised": "0" } },
  },
});

/** The sides of a parent with `preserve-3d`, which go back from its face. */
export const RaisedEdges = ({
  sides,
  depth,
  isRaised,
}: {
  sides: readonly Side[];
  depth: "page" | "desk";
  isRaised: boolean;
}) =>
  sides.map((side) => (
    <span
      key={side}
      className={cx(edge({ side, depth, isRaised }), raising({ isRaised }))}
      aria-hidden="true"
    />
  ));
