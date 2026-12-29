import type { PrimitiveAtom } from "jotai";
import { useId } from "react";

import { Checkbox } from "../../shared/checkbox.tsx";

import { useComments, useCommentsValue } from "./comments-context.ts";

export const AtomCheckbox = ({
  value,
  label,
  className,
}: {
  value: PrimitiveAtom<boolean>;
  label: string;
  className: string;
}) => {
  const { store } = useComments();
  const id = useId();
  return (
    <label className={className} htmlFor={id}>
      <Checkbox
        id={id}
        checked={useCommentsValue(value)}
        onChange={(event) => {
          store.set(value, event.currentTarget.checked);
        }}
      />
      {label}
    </label>
  );
};
