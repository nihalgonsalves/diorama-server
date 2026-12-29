// deno-fmt-ignore-file
// biome-ignore-all format: generated types do not need formatting
// prettier-ignore
import type { PathsForPages, GetConfigResponse, SearchCodecsForPages } from 'waku/router';

// prettier-ignore
import type { getConfig as File_404_getConfig } from './pages/404';
// prettier-ignore
import type { getConfig as File_Account_getConfig } from './pages/account';
// prettier-ignore
import type { getConfig as File_AuthLogin_getConfig } from './pages/auth/login';
// prettier-ignore
import type { getConfig as File_InvitationsToken_getConfig } from './pages/invitations/[token]';
// prettier-ignore
import type { getConfig as File_OauthConsent_getConfig } from './pages/oauth/consent';
// prettier-ignore
import type { getConfig as File_OrgSlugDioramasIdVersionId_getConfig } from './pages/org/[slug]/dioramas/[id]/[versionId]';
// prettier-ignore
import type { getConfig as File_OrgSlugDioramasIdIndex_getConfig } from './pages/org/[slug]/dioramas/[id]/index';
// prettier-ignore
import type { getConfig as File_OrgSlugDeleted_getConfig } from './pages/org/[slug]/deleted';
// prettier-ignore
import type { getConfig as File_OrgSlugIndex_getConfig } from './pages/org/[slug]/index';
// prettier-ignore
import type { getConfig as File_SignedOut_getConfig } from './pages/signed-out';
// prettier-ignore
import type { getConfig as File_Unsubscribe_getConfig } from './pages/unsubscribe';
// prettier-ignore
import type { getConfig as File_Unsubscribed_getConfig } from './pages/unsubscribed';

// prettier-ignore
type Page =
| ({ path: '/404' } & GetConfigResponse<typeof File_404_getConfig>)
| ({ path: '/account' } & GetConfigResponse<typeof File_Account_getConfig>)
| ({ path: '/auth/login' } & GetConfigResponse<typeof File_AuthLogin_getConfig>)
| ({ path: '/invitations/[token]' } & GetConfigResponse<typeof File_InvitationsToken_getConfig>)
| ({ path: '/oauth/consent' } & GetConfigResponse<typeof File_OauthConsent_getConfig>)
| ({ path: '/org/[slug]/dioramas/[id]/[versionId]' } & GetConfigResponse<typeof File_OrgSlugDioramasIdVersionId_getConfig>)
| ({ path: '/org/[slug]/dioramas/[id]' } & GetConfigResponse<typeof File_OrgSlugDioramasIdIndex_getConfig>)
| ({ path: '/org/[slug]/deleted' } & GetConfigResponse<typeof File_OrgSlugDeleted_getConfig>)
| ({ path: '/org/[slug]' } & GetConfigResponse<typeof File_OrgSlugIndex_getConfig>)
| ({ path: '/signed-out' } & GetConfigResponse<typeof File_SignedOut_getConfig>)
| ({ path: '/unsubscribe' } & GetConfigResponse<typeof File_Unsubscribe_getConfig>)
| ({ path: '/unsubscribed' } & GetConfigResponse<typeof File_Unsubscribed_getConfig>);

// prettier-ignore
declare module 'waku/router' {
  interface RouteConfig {
    paths: PathsForPages<Page>;
  }
  interface CreatePagesConfig {
    pages: Page;
  }
  interface SearchCodecsConfig extends SearchCodecsForPages<Page> {}
}
