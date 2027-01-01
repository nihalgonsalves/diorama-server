import { css } from "#styled-system/css";

import { pageContext } from "../http/page-context.ts";
import { isProjectSite, projectSiteUrl } from "../shared/project-site.ts";

const shortVersion = (version: string) =>
  version.replace(/^([0-9a-f]{7})[0-9a-f]{33}(-dirty)?$/, "$1$2");

export const ServerVersion = ({ className }: { className?: string }) => {
  const { version, publicUrl } = pageContext();
  const isAttributed = !isProjectSite(publicUrl);
  return (
    <span className={className}>
      {version !== undefined && `Version ${shortVersion(version)}`}
      {version !== undefined && isAttributed && " • "}
      {isAttributed && (
        <span className={css({ whiteSpace: "nowrap" })}>
          Powered by <a href={projectSiteUrl.href}>diorama-server</a>
        </span>
      )}
    </span>
  );
};
