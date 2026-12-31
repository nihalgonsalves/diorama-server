import { AppDioramaMenu } from "../diorama-menu/app-diorama-menu.tsx";
import { subpageOf } from "../page-state.ts";
import { isBehindLatest } from "../versions.ts";

import { shownPageAtom, statusAtom, titleAtom, toggledAtom } from "./create-viewer.ts";
import { HomeCrumbs } from "./home-crumbs.tsx";
import { useViewer, useViewerValue, useWatchedDiorama } from "./viewer-context.ts";

export const ViewerCrumbs = () => {
  const { viewer, config } = useViewer();
  const { role, shownVersion, linkedPath, lostAccess } = useWatchedDiorama();
  const title = useViewerValue(titleAtom);
  const status = useViewerValue(statusAtom);
  const shownPage = useViewerValue(shownPageAtom);
  const toggled = useViewerValue(toggledAtom);
  const { pinned, archived, owner, inSpace } = {
    ...config,
    ...(toggled?.since === config && toggled.change),
  };
  return (
    <HomeCrumbs
      appName={config.appName}
      orgSlug={config.homeOrgSlug}
      title={title}
      notLatest={isBehindLatest(shownVersion)}
      showHistory={viewer.showHistory}
      archived={archived}
      entryLink={{
        href: linkedPath,
        show: viewer.showEntryPage,
      }}
      subpage={subpageOf(shownPage)}
      loading={
        shownPage || status !== undefined || lostAccess ? undefined : { path: viewer.startPath }
      }
      menu={
        lostAccess ? undefined : (
          <AppDioramaMenu
            orgSlug={config.orgSlug}
            homeOrgSlug={config.homeOrgSlug}
            id={config.dioramaId}
            role={role}
            owner={owner}
            inSpace={inSpace}
            hasSpaces={config.hasSpaces}
            visibility={config.visibility}
            sharedWithYou={config.sharedWithYou}
            versionId={config.shownVersionId}
            title={title}
            description={config.description}
            hasThumbnail={config.hasThumbnail}
            pinned={pinned}
            archived={archived}
            place="shell"
            onToggled={(change) => {
              viewer.toggle(config, change);
            }}
            versionChoice={{ ...shownVersion, showHistory: viewer.showHistory }}
          />
        )
      }
    />
  );
};
