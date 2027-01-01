"use client";

import { type ReactNode, useState } from "react";

import {
  type McpServerInfo,
  opensInstalledApp,
  type SupportedApp,
} from "../../shared/supported-apps.ts";
import { useIsHydrated } from "../../shared/use-is-hydrated.ts";
import { StepsDialog } from "../steps-dialog.tsx";

export const ConnectButton = ({
  app: { name, connect },
  server,
  className,
  children,
}: {
  app: Pick<SupportedApp, "name" | "connect">;
  server: McpServerInfo;
  className: string;
  children: ReactNode;
}) => {
  const isHydrated = useIsHydrated();
  const [isOpen, setIsOpen] = useState(false);
  if (connect.type === "link") {
    const url = connect.urlFor(server);
    // A link that opens an app would leave an empty tab behind.
    const target = opensInstalledApp(url) ? undefined : "_blank";
    return (
      <a className={className} href={url} target={target} rel="noopener noreferrer">
        {children}
      </a>
    );
  }
  return (
    <>
      <button
        type="button"
        className={className}
        disabled={!isHydrated}
        onClick={() => {
          setIsOpen(true);
        }}
      >
        {children}
      </button>
      {isOpen && (
        <StepsDialog
          title={`Connect ${name}`}
          steps={connect.stepsFor(server)}
          onClose={() => {
            setIsOpen(false);
          }}
        />
      )}
    </>
  );
};
