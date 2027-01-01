import { roleSchema } from "@diorama-server/core/auth/roles";
import { returnPathSchema } from "@diorama-server/protocol/shell";
import { eventIterator, oc } from "@orpc/contract";
import { z } from "zod";

import {
  commentIdInputSchema,
  commentIdSchema,
  commentListSchema,
  newCommentSchema,
  resolveCommentInputSchema,
} from "./comments.ts";
import { changeAppPermissionsInputSchema, connectedAppSchema } from "./connected-apps.ts";
import {
  dioramaIdInputSchema,
  dioramaSummarySchema,
  dioramaUuidSchema,
  bindingHashSchema,
  duplicateDioramaInputSchema,
  pinDioramaInputSchema,
  setArchivedInputSchema,
  versionEntrySchema,
  versionHistorySchema,
  versionUuidSchema,
  versionNumberSchema,
  updateDetailsInputSchema,
} from "./diorama-tools.ts";
import { deleteFeedbackInputSchema } from "./feedback.ts";
import {
  acceptedInvitationSchema,
  acceptInvitationInputSchema,
  invitationInputSchema,
  approveInvitationsInputSchema,
  inviteInputSchema,
  inviteResultSchema,
} from "./invitations.ts";
import {
  pagedInputSchema,
  deletedListSchema,
  libraryInputSchema,
  librarySchema,
  spaceLibraryInputSchema,
  spaceLibrarySchema,
} from "./library.ts";
import { memberSummarySchema } from "./member.ts";
import { moveDestinationsSchema, moveInputSchema } from "./moving.ts";
import { clearPrivateAreaInputSchema, privateAreaListSchema } from "./private-areas.ts";
import { proposalIdInputSchema, sharingProposalSchema } from "./sharing-proposals.ts";
import {
  dioramaSharingSchema,
  findPeopleInputSchema,
  guestInputSchema,
  guestRoleInputSchema,
  foundPeopleSchema,
  notMembersDataSchema,
  saveSharingInputSchema,
} from "./sharing.ts";
import { signedInBrowserSchema } from "./signed-in-browsers.ts";
import {
  changeSpaceInputSchema,
  createSpaceInputSchema,
  spaceListInputSchema,
  spaceListSchema,
} from "./spaces.ts";
import { authorshipSchema } from "./untrusted.ts";

export const apiPrefix = "/api";

export const bootstrapResultSchema = z.object({
  url: z.url({ protocol: /^https?$/ }),
  title: z.string(),
});

const procedure = oc.errors({ UNAUTHORIZED: {}, NOT_FOUND: {}, FORBIDDEN: {} });

export const changedDioramaSchema = z.object({ diorama: dioramaSummarySchema });

export const versionListSchema = z.object({
  role: roleSchema.describe("Your role on the diorama."),
  versions: z.array(versionEntrySchema).describe("The newest versions, newest first."),
});

export const destructiveTag = "destructive";

export const viewContract = {
  dioramas: {
    versions: procedure
      .route({
        method: "GET",
        path: "/dioramas/{diorama_id}/versions",
        summary: "List versions",
        description: "The diorama's newest versions, so the view can follow new ones.",
      })
      .input(dioramaIdInputSchema)
      .output(versionListSchema),
    pageAuthorship: procedure
      .route({
        method: "GET",
        path: "/dioramas/{diorama_id}/page-authorship",
        summary: "Get page authorship",
        description:
          "Everyone who contributed content or page data up to now, so could have chosen what the page says.",
      })
      .input(dioramaIdInputSchema)
      .output(authorshipSchema),
    remove: procedure
      .route({
        method: "DELETE",
        path: "/dioramas/{diorama_id}",
        successStatus: 204,
        summary: "Delete diorama",
        description: "The user deletes one of their dioramas.",
      })
      .input(dioramaIdInputSchema),
    restore: procedure
      .route({
        method: "POST",
        path: "/dioramas/{diorama_id}/restore",
        successStatus: 204,
        summary: "Restore diorama",
        description: "The user restores one of their deleted dioramas.",
      })
      .input(dioramaIdInputSchema),
    pin: procedure
      .route({
        method: "PUT",
        path: "/dioramas/{diorama_id}/pinned",
        successStatus: 204,
        summary: "Pin diorama",
        description: "The user pins or unpins a diorama.",
      })
      .input(pinDioramaInputSchema),
    setArchived: procedure
      .route({
        method: "PUT",
        path: "/dioramas/{diorama_id}/archived",
        successStatus: 204,
        summary: "Archive diorama",
        description: "The user archives or unarchives one of their dioramas.",
      })
      .input(setArchivedInputSchema),
    duplicate: procedure
      .route({
        method: "POST",
        path: "/dioramas/{diorama_id}/duplicate",
        successStatus: 201,
        summary: "Duplicate diorama",
        description: "The user copies a version into a new diorama.",
      })
      .errors({ BAD_REQUEST: {} })
      .input(duplicateDioramaInputSchema)
      .output(changedDioramaSchema),
    updateDetails: procedure
      .route({
        method: "PATCH",
        path: "/dioramas/{diorama_id}",
        summary: "Update diorama details",
        description:
          "Publish a new version whose index.html has this title, description and thumbnail.",
      })
      .errors({ BAD_REQUEST: {}, CONFLICT: {} })
      .input(updateDetailsInputSchema)
      .output(changedDioramaSchema),
  },
  comments: {
    list: procedure
      .route({
        method: "GET",
        path: "/dioramas/{diorama_id}/comments",
        summary: "List comments",
        description: "Every comment thread on a diorama.",
      })
      .input(dioramaIdInputSchema)
      .output(commentListSchema),
    add: procedure
      .route({
        method: "POST",
        path: "/dioramas/{diorama_id}/comments",
        successStatus: 201,
        summary: "Add comment",
        description: "The user adds a comment or a reply.",
      })
      .errors({ BAD_REQUEST: {}, TOO_MANY_REQUESTS: {} })
      .input(newCommentSchema.extend({ diorama_id: dioramaUuidSchema }))
      .output(commentIdSchema),
    resolve: procedure
      .route({
        method: "PUT",
        path: "/comments/{comment_id}/resolved",
        successStatus: 204,
        summary: "Resolve comment",
        description: "The user resolves a thread or opens it again.",
      })
      .input(resolveCommentInputSchema.extend({ resolved: z.boolean() })),
    remove: procedure
      .route({
        method: "DELETE",
        path: "/comments/{comment_id}",
        successStatus: 204,
        summary: "Delete comment",
        description: "The user deletes one of their own comments.",
      })
      .input(commentIdInputSchema),
  },
  moving: {
    destinations: procedure
      .errors({ NEEDS_BROWSER: { status: 409 } })
      .route({
        method: "GET",
        path: "/dioramas/{diorama_id}/destinations",
        summary: "List spaces to move to",
        description: "The spaces that the user can use, and the space that owns the diorama now.",
      })
      .input(dioramaIdInputSchema)
      .output(moveDestinationsSchema),
    move: procedure
      .errors({ SPACE_NOT_USABLE: { status: 409 }, NEEDS_BROWSER: { status: 409 } })
      .route({
        method: "PUT",
        path: "/dioramas/{diorama_id}/owner",
        tags: [destructiveTag],
        successStatus: 204,
        summary: "Move diorama",
        description: "The user moves a diorama to a space or to their own library.",
      })
      .input(moveInputSchema),
  },
};

export const viewToolName = (path: readonly string[]) =>
  `view_${path.map((part) => part.replaceAll(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)).join("_")}`;

export const apiContract = {
  ...viewContract,
  dioramas: {
    ...viewContract.dioramas,
    /** Not for views: no MCP tool deletes a diorama permanently. */
    purge: procedure
      .route({
        method: "DELETE",
        path: "/deleted-dioramas/{diorama_id}",
        successStatus: 204,
        summary: "Delete diorama permanently",
        description: "The user deletes one of their deleted dioramas for good.",
      })
      .input(dioramaIdInputSchema),
    /** Not for views: chats have no version history. */
    history: procedure
      .route({ method: "GET", path: "/dioramas/{diorama_id}/versions/history" })
      .input(
        z.object({
          diorama_id: dioramaUuidSchema,
          before: z.coerce.number<number>().pipe(versionNumberSchema).optional(),
        }),
      )
      .output(versionHistorySchema),
    restoreVersion: procedure
      .route({ method: "POST", path: "/dioramas/{diorama_id}/versions/{version_id}/restore" })
      .errors({ BAD_REQUEST: {}, CONFLICT: {} })
      .input(
        z.object({
          diorama_id: dioramaUuidSchema,
          version_id: versionUuidSchema,
          base_version_id: versionUuidSchema,
        }),
      )
      .output(changedDioramaSchema),
    /** Not for views: browsers install nothing from a frame. */
    beginInstalling: procedure
      .route({ method: "POST", path: "/dioramas/{diorama_id}/install" })
      .input(dioramaIdInputSchema)
      .output(z.object({ manifest_url: z.url({ protocol: /^https?$/ }) })),
    /** The newest versions now and after each publish, failing once they can no longer be read. */
    watchVersions: procedure
      .route({ method: "GET", path: "/dioramas/{diorama_id}/versions/events" })
      .errors({ TOO_MANY_REQUESTS: {} })
      .input(dioramaIdInputSchema)
      .output(eventIterator(versionListSchema)),
  },
  comments: {
    ...viewContract.comments,
    /** Every thread now and after each change, failing once they can no longer be read. */
    watch: procedure
      .route({ method: "GET", path: "/dioramas/{diorama_id}/comments/events" })
      .errors({ TOO_MANY_REQUESTS: {} })
      .input(dioramaIdInputSchema)
      .output(eventIterator(commentListSchema)),
  },
  /** Not for views, whose procedures are MCP tools: no tool changes who can open a diorama. */
  sharing: {
    get: procedure
      .route({ method: "GET", path: "/dioramas/{diorama_id}/sharing" })
      .input(dioramaIdInputSchema)
      .output(dioramaSharingSchema),
    save: procedure
      .route({ method: "PUT", path: "/dioramas/{diorama_id}/sharing" })
      .errors({
        BAD_REQUEST: {},
        CONFLICT: { data: dioramaSharingSchema },
        NOT_MEMBERS: { status: 422, data: notMembersDataSchema },
        PROPOSAL_ENDED: { status: 410 },
      })
      .input(saveSharingInputSchema)
      .output(dioramaSharingSchema),
    setGuestRole: procedure
      .route({ method: "PUT", path: "/dioramas/{diorama_id}/guests/{user_id}" })
      .errors({ CONFLICT: { data: dioramaSharingSchema } })
      .input(guestRoleInputSchema)
      .output(dioramaSharingSchema),
    removeGuest: procedure
      .route({ method: "DELETE", path: "/dioramas/{diorama_id}/guests/{user_id}" })
      .errors({ CONFLICT: { data: dioramaSharingSchema } })
      .input(guestInputSchema)
      .output(dioramaSharingSchema),
    leave: procedure
      .route({
        method: "DELETE",
        path: "/dioramas/{diorama_id}/sharing/me",
        successStatus: 204,
      })
      .input(dioramaIdInputSchema),
    getProposal: procedure
      .route({ method: "GET", path: "/dioramas/{diorama_id}/sharing/proposals/{proposal_id}" })
      .errors({ PROPOSAL_ENDED: { status: 410 } })
      .input(proposalIdInputSchema)
      .output(sharingProposalSchema),
    denyProposal: procedure
      .route({
        method: "DELETE",
        path: "/dioramas/{diorama_id}/sharing/proposals/{proposal_id}",
        successStatus: 204,
      })
      .errors({ PROPOSAL_ENDED: { status: 410 } })
      .input(proposalIdInputSchema),
    /** A POST, so that the emails stay out of URLs and logs. */
    findPeople: procedure
      .route({ method: "POST", path: "/dioramas/{diorama_id}/sharing/find-people" })
      .input(findPeopleInputSchema)
      .output(foundPeopleSchema),
  },
  invitations: {
    send: procedure
      .route({ method: "POST", path: "/dioramas/{diorama_id}/invitations" })
      .input(inviteInputSchema)
      .output(inviteResultSchema),
    approveProposal: procedure
      .route({
        method: "POST",
        path: "/dioramas/{diorama_id}/sharing/proposals/{proposal_id}/invitations",
      })
      .errors({ PROPOSAL_ENDED: { status: 410 } })
      .input(approveInvitationsInputSchema)
      .output(inviteResultSchema),
    remove: procedure
      .route({
        method: "DELETE",
        path: "/dioramas/{diorama_id}/invitations/{invitation_id}",
        successStatus: 204,
      })
      .input(invitationInputSchema),
    accept: procedure
      .route({ method: "POST", path: "/invitations/accept" })
      .input(acceptInvitationInputSchema)
      .output(acceptedInvitationSchema),
  },
  /** Not for views: no tool deletes what other people keep private. */
  privateAreas: {
    list: procedure
      .route({ method: "GET", path: "/dioramas/{diorama_id}/private-areas" })
      .input(dioramaIdInputSchema)
      .output(privateAreaListSchema),
    clear: procedure
      .route({
        method: "DELETE",
        path: "/dioramas/{diorama_id}/private-areas/{user_id}",
        successStatus: 204,
      })
      .input(clearPrivateAreaInputSchema),
  },
  /** Not for views, which list through MCP tools. */
  library: {
    watch: procedure
      .route({ method: "GET", path: "/library/events" })
      .errors({ BAD_REQUEST: {}, TOO_MANY_REQUESTS: {} })
      .input(libraryInputSchema)
      .output(eventIterator(librarySchema)),
    watchSpace: procedure
      .route({ method: "GET", path: "/library/spaces/{space_id}/events" })
      .errors({ TOO_MANY_REQUESTS: {} })
      .input(spaceLibraryInputSchema)
      .output(eventIterator(spaceLibrarySchema)),
    watchDeleted: procedure
      .route({ method: "GET", path: "/library/deleted/events" })
      .errors({ BAD_REQUEST: {}, TOO_MANY_REQUESTS: {} })
      .input(pagedInputSchema)
      .output(eventIterator(deletedListSchema)),
  },
  /** Not for views, whose procedures are MCP tools: only a person in their browser changes what apps may do. */
  connectedApps: {
    watch: procedure
      .route({ method: "GET", path: "/connected-apps/events" })
      .errors({ TOO_MANY_REQUESTS: {} })
      .output(eventIterator(z.array(connectedAppSchema))),
    changePermissions: procedure
      .route({ method: "PATCH", path: "/connected-apps/permissions", successStatus: 204 })
      .input(changeAppPermissionsInputSchema),
    disconnect: procedure
      .route({ method: "POST", path: "/connected-apps/disconnect", successStatus: 204 })
      .input(z.object({ client_id: z.string().min(1) })),
    disconnectAll: procedure.route({
      method: "POST",
      path: "/connected-apps/disconnect-all",
      successStatus: 204,
    }),
  },
  /** Not for views either: only a person in their browser signs out others. */
  signedInBrowsers: {
    watch: procedure
      .route({ method: "GET", path: "/signed-in-browsers/events" })
      .errors({ TOO_MANY_REQUESTS: {} })
      .output(eventIterator(z.array(signedInBrowserSchema))),
    signOut: procedure
      .route({ method: "POST", path: "/signed-in-browsers/sign-out", successStatus: 204 })
      .input(z.object({ id: z.uuid() })),
    signOutOthers: procedure.route({
      method: "POST",
      path: "/signed-in-browsers/sign-out-others",
      successStatus: 204,
    }),
  },
  /** Keep out of views. Only a person in their browser can create or change spaces. */
  spaces: {
    list: procedure
      .route({ method: "GET", path: "/orgs/{org_id}/spaces" })
      .input(spaceListInputSchema)
      .output(spaceListSchema),
    create: procedure
      .route({ method: "POST", path: "/orgs/{org_id}/spaces", successStatus: 204 })
      .input(createSpaceInputSchema),
    change: procedure
      .route({ method: "PATCH", path: "/orgs/{org_id}/spaces/{space_id}", successStatus: 204 })
      .input(changeSpaceInputSchema),
  },
  /** Keep out of views. Only an admin in their browser can delete reports. */
  feedback: {
    delete: procedure
      .route({
        method: "DELETE",
        path: "/orgs/{org_id}/feedback/{report_id}",
        successStatus: 204,
      })
      .input(deleteFeedbackInputSchema),
  },
  accountDeletion: {
    confirmAtProvider: procedure
      .errors({ SERVICE_UNAVAILABLE: {} })
      .route({ method: "POST", path: "/account-deletion/confirm-at-provider" })
      .output(z.object({ url: z.url() })),
  },
  session: {
    me: procedure.route({ method: "GET", path: "/me" }).output(memberSummarySchema),
  },
  shell: {
    bootstrap: procedure
      .route({ method: "POST", path: "/dioramas/{diorama_id}/bootstrap" })
      .input(
        z.object({
          diorama_id: dioramaUuidSchema,
          binding_hash: bindingHashSchema,
          version_id: versionUuidSchema,
          path: z.optional(returnPathSchema),
        }),
      )
      .output(bootstrapResultSchema),
  },
};
