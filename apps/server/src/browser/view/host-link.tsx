import { useAtomValue } from "jotai";
import type { MouseEvent, ReactNode } from "react";

import { isMiddleClick } from "../../shared/links.ts";

import { openThroughHost } from "./host-refusal.tsx";
import { hostCapabilitiesAtom } from "./state.ts";

/** Opens through the host if it can. If not, the sandbox may block the link. */
export const HostLink = ({
  url,
  className,
  children,
}: {
  url: string;
  className?: string;
  children: ReactNode;
}) => {
  const canOpenLinks = useAtomValue(hostCapabilitiesAtom)?.openLinks !== undefined;
  const open = canOpenLinks
    ? (event: MouseEvent) => {
        event.preventDefault();
        openThroughHost(url);
      }
    : undefined;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
      onClick={open}
      onAuxClick={(event) => {
        if (isMiddleClick(event)) open?.(event);
      }}
    >
      {children}
    </a>
  );
};
