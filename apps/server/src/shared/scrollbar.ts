export const thinScrollbar = {
  scrollbarWidth: "thin",
  _moreContrast: { scrollbarWidth: "auto" },
} as const;

export const stableScrollbar = { scrollbarGutter: "stable", ...thinScrollbar } as const;
