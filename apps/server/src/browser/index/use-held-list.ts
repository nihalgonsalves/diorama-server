import { useState } from "react";

export type HoldFor = (cardId: string, isOpen: boolean) => void;

/** Keeps the list still behind an open menu or dialog, which would close if its card went away. */
export const useHeldList = <List>(list: List, renderedAt: string) => {
  const [held, setHeld] = useState<{ list: List; renderedAt: string; cardId: string }>();
  const holdFor: HoldFor = (cardId, isOpen) => {
    if (isOpen) setHeld({ list, renderedAt, cardId });
    else setHeld((current) => (current?.cardId === cardId ? undefined : current));
  };
  return { shown: held?.renderedAt === renderedAt ? held.list : list, holdFor };
};
