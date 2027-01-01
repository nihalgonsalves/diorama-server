/** `auxclick` fires for every button but the main one. */
export const isMiddleClick = (event: { button: number }) => event.button === 1;

/** Clicks the browser opens somewhere else, such as a new tab, rather than in place. */
export const opensElsewhere = (event: {
  button: number;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}) => event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey;
