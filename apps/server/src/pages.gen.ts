// deno-fmt-ignore-file
// biome-ignore-all format: generated types do not need formatting
// prettier-ignore
import type { PathsForPages, GetConfigResponse, SearchCodecsForPages } from 'waku/router';

// prettier-ignore
import type { getConfig as File_404_getConfig } from './pages/404';
// prettier-ignore
import type { getConfig as File_Account_getConfig } from './pages/account';
// prettier-ignore
import type { getConfig as File_AuthReview_getConfig } from './pages/auth/review';
// prettier-ignore
import type { getConfig as File_AuthSignIn_getConfig } from './pages/auth/sign-in';
// prettier-ignore
import type { getConfig as File_DocsSlugs_getConfig } from './pages/docs/[...slugs]';
// prettier-ignore
import type { getConfig as File_DocsIndex_getConfig } from './pages/docs/index';
// prettier-ignore
import type { getConfig as File_Index_getConfig } from './pages/index';
// prettier-ignore
import type { getConfig as File_InvitationsToken_getConfig } from './pages/invitations/[token]';
// prettier-ignore
import type { getConfig as File_OauthConsent_getConfig } from './pages/oauth/consent';
// prettier-ignore
import type { getConfig as File_OrgSlugAdminActivity_getConfig } from './pages/org/[slug]/admin/activity';
// prettier-ignore
import type { getConfig as File_OrgSlugAdminFeedback_getConfig } from './pages/org/[slug]/admin/feedback';
// prettier-ignore
import type { getConfig as File_OrgSlugAdminIndex_getConfig } from './pages/org/[slug]/admin/index';
// prettier-ignore
import type { getConfig as File_OrgSlugDeleted_getConfig } from './pages/org/[slug]/deleted';
// prettier-ignore
import type { getConfig as File_OrgSlugDioramasIdVersionId_getConfig } from './pages/org/[slug]/dioramas/[id]/[versionId]';
// prettier-ignore
import type { getConfig as File_OrgSlugDioramasIdIndex_getConfig } from './pages/org/[slug]/dioramas/[id]/index';
// prettier-ignore
import type { getConfig as File_OrgSlugIndex_getConfig } from './pages/org/[slug]/index';
// prettier-ignore
import type { getConfig as File_OrgSlugSpacesSpaceId_getConfig } from './pages/org/[slug]/spaces/[spaceId]';
// prettier-ignore
import type { getConfig as File_OrgSlugSpacesIndex_getConfig } from './pages/org/[slug]/spaces/index';
// prettier-ignore
import type { getConfig as File_Unsubscribe_getConfig } from './pages/unsubscribe';
// prettier-ignore
import type { getConfig as File_Unsubscribed_getConfig } from './pages/unsubscribed';
// prettier-ignore
import type { getConfig as File_DocsLayout_getConfig } from './pages/docs/_layout';

// prettier-ignore
type Page =
| ({ path: '/404' } & GetConfigResponse<typeof File_404_getConfig>)
| ({ path: '/account' } & GetConfigResponse<typeof File_Account_getConfig>)
| ({ path: '/auth/review' } & GetConfigResponse<typeof File_AuthReview_getConfig>)
| ({ path: '/auth/sign-in' } & GetConfigResponse<typeof File_AuthSignIn_getConfig>)
| ({ path: '/docs/[...slugs]' } & GetConfigResponse<typeof File_DocsSlugs_getConfig>)
| ({ path: '/docs' } & GetConfigResponse<typeof File_DocsIndex_getConfig>)
| ({ path: '/' } & GetConfigResponse<typeof File_Index_getConfig>)
| ({ path: '/invitations/[token]' } & GetConfigResponse<typeof File_InvitationsToken_getConfig>)
| ({ path: '/oauth/consent' } & GetConfigResponse<typeof File_OauthConsent_getConfig>)
| ({ path: '/org/[slug]/admin/activity' } & GetConfigResponse<typeof File_OrgSlugAdminActivity_getConfig>)
| ({ path: '/org/[slug]/admin/feedback' } & GetConfigResponse<typeof File_OrgSlugAdminFeedback_getConfig>)
| ({ path: '/org/[slug]/admin' } & GetConfigResponse<typeof File_OrgSlugAdminIndex_getConfig>)
| ({ path: '/org/[slug]/deleted' } & GetConfigResponse<typeof File_OrgSlugDeleted_getConfig>)
| ({ path: '/org/[slug]/dioramas/[id]/[versionId]' } & GetConfigResponse<typeof File_OrgSlugDioramasIdVersionId_getConfig>)
| ({ path: '/org/[slug]/dioramas/[id]' } & GetConfigResponse<typeof File_OrgSlugDioramasIdIndex_getConfig>)
| ({ path: '/org/[slug]' } & GetConfigResponse<typeof File_OrgSlugIndex_getConfig>)
| ({ path: '/org/[slug]/spaces/[spaceId]' } & GetConfigResponse<typeof File_OrgSlugSpacesSpaceId_getConfig>)
| ({ path: '/org/[slug]/spaces' } & GetConfigResponse<typeof File_OrgSlugSpacesIndex_getConfig>)
| ({ path: '/unsubscribe' } & GetConfigResponse<typeof File_Unsubscribe_getConfig>)
| ({ path: '/unsubscribed' } & GetConfigResponse<typeof File_Unsubscribed_getConfig>);

// prettier-ignore
type Layout =
| ({ path: '/docs' } & Awaited<ReturnType<typeof File_DocsLayout_getConfig>>);

// prettier-ignore
declare module 'waku/router' {
  interface RouteConfig {
    paths: PathsForPages<Page>;
  }
  interface CreatePagesConfig {
    pages: Page;
    layouts: Layout;
  }
  interface SearchCodecsConfig extends SearchCodecsForPages<Page> {}
}
