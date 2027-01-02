import { css } from "#styled-system/css";

import type { SupportedApp } from "../../shared/supported-apps.ts";

const formerNameStyle = css({
  display: "block",
  color: "text-secondary",
  fontSize: "text-xs",
  lineHeight: "text-xs",
  fontWeight: "normal",
});

export const AppName = ({
  app: { name, formerName },
}: {
  app: Pick<SupportedApp, "name" | "formerName">;
}) => (
  <>
    {name}
    {formerName !== undefined && <span className={formerNameStyle}> formerly {formerName}</span>}
  </>
);
