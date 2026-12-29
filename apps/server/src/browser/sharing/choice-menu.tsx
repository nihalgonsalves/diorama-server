import { Menu } from "@base-ui/react/menu";
import {
  guestRoleSchema,
  type SharedRole,
  sharedRoleSchema,
} from "@diorama-server/core/auth/roles";
import { Check, ChevronDown, UserMinus } from "lucide-react";
import { useId, useRef, useState } from "react";

import { css, cx } from "#styled-system/css";
import { button } from "#styled-system/recipes";

import { iconStyle } from "../../shared/icon.ts";
import { menuStyles } from "../../shared/menu.ts";

import { hintStyle } from "./dialog-styles.ts";
import { roleText } from "./role-text.ts";

const styles = {
  ...menuStyles,
  trigger: cx(
    button({ variant: "ghost" }),
    menuStyles.trigger,
    css({
      flexShrink: "0",
      gap: "1",
      // Saves are usually quicker, and would make it flicker.
      _disabled: { color: "text-disabled", transition: "[color 0s 0.3s]" },
    }),
  ),
  role: css({
    marginInlineEnd: "-2",
    paddingInline: "2",
    fontWeight: "normal",
    _narrow: { paddingBlock: "3" },
  }),
  popup: cx(menuStyles.popup, css({ maxWidth: "[20rem]" })),
  check: cx(menuStyles.check, css({ alignSelf: "start", marginTop: "0.5" })),
  danger: css({ color: "text-danger" }),
};

type Option<Value> = { value: Value; label: string; hint?: string };

const Choice = ({ value, label, hint }: Option<string>) => {
  const id = useId();
  return (
    <Menu.RadioItem
      value={value}
      closeOnClick
      className={styles.radioItem}
      aria-labelledby={`${id}-label`}
      aria-describedby={hint === undefined ? undefined : `${id}-hint`}
    >
      <Menu.RadioItemIndicator keepMounted className={styles.check}>
        <Check className={iconStyle} />
      </Menu.RadioItemIndicator>
      <span>
        <span id={`${id}-label`}>{label}</span>
        {hint !== undefined && (
          <span id={`${id}-hint`} className={hintStyle}>
            {hint}
          </span>
        )}
      </span>
    </Menu.RadioItem>
  );
};

export type ChoiceMenuProps<Value> = {
  label: string;
  value: Value;
  options: readonly Option<Value>[];
  align?: "start" | "end";
  disabled: boolean;
  onChange: (value: Value) => void;
  removal?: { nextFocus: () => HTMLElement | null; onRemove: () => void };
};

export const ChoiceMenu = <Value extends string>({
  label,
  value,
  options,
  align = "end",
  disabled,
  onChange,
  removal,
  className,
}: ChoiceMenuProps<Value> & { className: string }) => {
  const [open, setOpen] = useState(false);
  if (open && disabled) setOpen(false);
  const removing = useRef(false);
  const focusAfterRemoval = useRef<HTMLElement>(null);
  const shown = options.find((option) => option.value === value)?.label ?? "";
  return (
    <Menu.Root
      open={open}
      onOpenChange={(nowOpen, change) => {
        if (nowOpen && disabled) {
          change.cancel();
          return;
        }
        if (nowOpen) removing.current = false;
        setOpen(nowOpen);
      }}
    >
      <Menu.Trigger
        className={cx(styles.trigger, className)}
        aria-label={`${label}: ${shown}`}
        aria-disabled={disabled}
      >
        {shown}
        <ChevronDown className={iconStyle} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner align={align} sideOffset={4}>
          <Menu.Popup
            className={styles.popup}
            finalFocus={() => (removing.current && focusAfterRemoval.current) || true}
          >
            <Menu.RadioGroup
              value={value}
              onValueChange={(picked: Value) => {
                if (picked !== value && !disabled) onChange(picked);
              }}
            >
              {options.map((option) => (
                <Choice key={option.value} {...option} />
              ))}
            </Menu.RadioGroup>
            {removal && (
              <>
                <Menu.Separator className={styles.separator} />
                <Menu.Item
                  className={cx(styles.item, styles.danger)}
                  onClick={() => {
                    removing.current = true;
                    focusAfterRemoval.current = removal.nextFocus();
                    removal.onRemove();
                  }}
                >
                  <UserMinus className={iconStyle} />
                  Remove
                </Menu.Item>
              </>
            )}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
};

const optionsFor = <Role extends SharedRole>(roles: readonly Role[]) =>
  roles.map((value) => ({
    value,
    label: roleText[value].label,
    hint: roleText[value].hint,
  }));

export const sharedRoleOptions = optionsFor(sharedRoleSchema.options);
export const guestRoleOptions = optionsFor(guestRoleSchema.options);

export const RoleMenu = <Role extends SharedRole>(props: ChoiceMenuProps<Role>) => (
  <ChoiceMenu {...props} className={styles.role} />
);
