import { css, cva, cx } from "#styled-system/css";
import type { SystemStyleObject } from "#styled-system/types";

import type { Voter } from "./demo-state.ts";

const color = cva({
  base: {},
  variants: {
    person: {
      maya: { "--person": "{colors.paper-sun}" },
      jo: { "--person": "{colors.paper-mint}" },
      you: { "--person": "{colors.paper-orange}" },
      zoe: { "--person": "{colors.paper-lilac}" },
      ali: { "--person": "{colors.paper-lilac}" },
      sam: { "--person": "{colors.paper-lilac}" },
      kim: { "--person": "{colors.paper-lilac}" },
    } satisfies Record<Voter, SystemStyleObject>,
  },
});

const fill = css({ background: "[var(--person)]", color: "paper-ink" });
const shape = css({ fill: "[var(--person)]" });

export const personFill = (person: Voter) => cx(fill, color({ person }));
export const personShape = (person: Voter) => cx(shape, color({ person }));
