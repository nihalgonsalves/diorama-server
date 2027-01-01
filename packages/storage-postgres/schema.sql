-- Generated from the migrations by dev/database-schemas.ts. Run pnpm codegen.

CREATE FUNCTION public.raise_access_version() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  PERFORM FROM dioramas WHERE id IN (SELECT diorama_id FROM removed) ORDER BY id FOR NO KEY UPDATE;
  UPDATE dioramas SET access_version = access_version + 1 WHERE id IN (SELECT diorama_id FROM removed);
  RETURN NULL;
END
$$;

CREATE TABLE public.access_tokens (
    token_hash text NOT NULL,
    grant_id uuid NOT NULL,
    issued_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL
);

CREATE TABLE public.account_deletions (
    user_id uuid NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    last_run_at timestamp with time zone
);

CREATE TABLE public.accounts (
    issuer text NOT NULL,
    subject text NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_signed_in_at timestamp with time zone DEFAULT now() NOT NULL,
    access_ended_at timestamp with time zone,
    sealed_refresh_token text,
    provider_confirmed_at timestamp with time zone DEFAULT now() NOT NULL,
    provider_inconclusive_at timestamp with time zone,
    provider_check_failed_at timestamp with time zone,
    provider_check_lease_expires_at timestamp with time zone
);

CREATE TABLE public.authorization_codes (
    code_hash text NOT NULL,
    user_id uuid NOT NULL,
    org_id uuid NOT NULL,
    issuer text NOT NULL,
    subject text NOT NULL,
    signed_in_at timestamp with time zone NOT NULL,
    client_id text NOT NULL,
    redirect_uri text NOT NULL,
    code_challenge text NOT NULL,
    state text,
    resource text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    shares_from_chat boolean DEFAULT false NOT NULL,
    sends_feedback boolean DEFAULT true NOT NULL
);

CREATE TABLE public.browser_sessions (
    id_hash text NOT NULL,
    public_id uuid DEFAULT gen_random_uuid() NOT NULL,
    browser text,
    user_id uuid NOT NULL,
    org_id uuid NOT NULL,
    issuer text NOT NULL,
    subject text NOT NULL,
    signed_in_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL
);

CREATE TABLE public.comment_feeds (
    diorama_id uuid NOT NULL,
    seq integer NOT NULL
);

CREATE TABLE public.comments (
    id uuid DEFAULT uuidv7() NOT NULL,
    diorama_id uuid NOT NULL,
    version_id uuid NOT NULL,
    thread_id uuid,
    author_id uuid,
    agent text,
    agent_grant_id uuid,
    via_app text,
    seq integer NOT NULL,
    body text,
    anchor jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    resolved_by uuid,
    CONSTRAINT comments_deleted CHECK ((((author_id IS NULL) = (body IS NULL)) AND ((author_id IS NOT NULL) OR (thread_id IS NULL))))
);

CREATE TABLE public.content_bootstraps (
    token_hash text NOT NULL,
    user_id uuid NOT NULL,
    org_id uuid NOT NULL,
    session_id_hash text,
    grant_id uuid,
    frame_ancestors text[] NOT NULL,
    diorama_id uuid NOT NULL,
    version_id uuid,
    draft_id uuid,
    binding_hash text,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT content_bootstraps_one_holder CHECK (((session_id_hash IS NULL) <> (grant_id IS NULL))),
    CONSTRAINT content_bootstraps_one_page CHECK (((version_id IS NULL) <> (draft_id IS NULL))),
    CONSTRAINT content_bootstraps_unbound_links CHECK (((binding_hash IS NOT NULL) OR ((grant_id IS NOT NULL) AND (cardinality(frame_ancestors) = 0)))),
    CONSTRAINT content_bootstraps_unframed_drafts CHECK (((draft_id IS NULL) OR (cardinality(frame_ancestors) = 0)))
);

CREATE TABLE public.diorama_access (
    diorama_id uuid NOT NULL,
    org_id uuid NOT NULL,
    subject text NOT NULL,
    user_id uuid,
    role text NOT NULL,
    granted_by uuid,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT diorama_access_role CHECK ((role = ANY (ARRAY['viewer'::text, 'commenter'::text, 'editor'::text]))),
    CONSTRAINT diorama_access_subject CHECK (
CASE subject
    WHEN 'person'::text THEN (user_id IS NOT NULL)
    WHEN 'everyone'::text THEN (user_id IS NULL)
    ELSE false
END)
);

CREATE TABLE public.diorama_contributors (
    diorama_id uuid NOT NULL,
    user_id uuid,
    kind text NOT NULL,
    CONSTRAINT diorama_contributors_kind CHECK ((kind = ANY (ARRAY['content'::text, 'data'::text])))
);

CREATE TABLE public.diorama_files_to_delete (
    diorama_id uuid NOT NULL,
    org_id uuid NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.diorama_pins (
    user_id uuid NOT NULL,
    diorama_id uuid NOT NULL,
    pinned_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.diorama_versions (
    id uuid NOT NULL,
    diorama_id uuid NOT NULL,
    number integer NOT NULL,
    title text,
    description text,
    thumbnail_path text,
    data_rules jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.dioramas (
    id uuid NOT NULL,
    org_id uuid NOT NULL,
    owner_id uuid,
    current_version_id uuid NOT NULL,
    access_version integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    archived_at timestamp with time zone,
    deleted_at timestamp with time zone,
    space_id uuid,
    CONSTRAINT dioramas_one_owner CHECK (((owner_id IS NULL) <> (space_id IS NULL)))
);

CREATE TABLE public.download_tokens (
    token_hash text NOT NULL,
    user_id uuid NOT NULL,
    org_id uuid NOT NULL,
    grant_id uuid NOT NULL,
    diorama_id uuid NOT NULL,
    version_id uuid NOT NULL,
    expires_at timestamp with time zone NOT NULL
);

CREATE TABLE public.draft_files (
    draft_id uuid NOT NULL,
    path text NOT NULL,
    sha256 text NOT NULL,
    size integer NOT NULL,
    content_type text NOT NULL
);

CREATE TABLE public.drafts (
    id uuid NOT NULL,
    token_hash text NOT NULL,
    token_expires_at timestamp with time zone NOT NULL,
    user_id uuid NOT NULL,
    org_id uuid NOT NULL,
    grant_id uuid NOT NULL,
    diorama_id uuid NOT NULL,
    base_version_id uuid,
    revision integer DEFAULT 0 NOT NULL,
    expires_at timestamp with time zone NOT NULL
);

CREATE TABLE public.email_counts (
    counts text NOT NULL,
    subject text NOT NULL,
    window_start timestamp with time zone DEFAULT now() NOT NULL,
    count integer NOT NULL
);

CREATE TABLE public.email_opt_outs (
    folded_email text NOT NULL,
    opted_out_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.event_subscriptions (
    id text NOT NULL,
    user_id uuid NOT NULL,
    org_id uuid NOT NULL,
    grant_id uuid NOT NULL,
    diorama_id uuid NOT NULL,
    url text NOT NULL,
    sealed_secret text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    cursor integer NOT NULL,
    message_salt uuid DEFAULT gen_random_uuid() NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    lease_id uuid,
    lease_expires_at timestamp with time zone,
    suspended_at timestamp with time zone,
    failed_since timestamp with time zone,
    last_error text,
    last_delivery_at timestamp with time zone
);

CREATE TABLE public.feedback_details (
    report_id uuid NOT NULL,
    user_id uuid NOT NULL,
    details text NOT NULL,
    note text,
    user_agent text,
    expires_at timestamp with time zone NOT NULL
);

CREATE TABLE public.feedback_reports (
    id uuid DEFAULT uuidv7() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    server_version text NOT NULL,
    client_name text,
    client_version text,
    client_capabilities jsonb,
    report jsonb NOT NULL
);

CREATE TABLE public.grants (
    id uuid DEFAULT uuidv7() NOT NULL,
    user_id uuid NOT NULL,
    org_id uuid NOT NULL,
    issuer text NOT NULL,
    subject text NOT NULL,
    signed_in_at timestamp with time zone NOT NULL,
    client_id text NOT NULL,
    resource text NOT NULL,
    connection_hash text NOT NULL,
    refresh_token_hash text NOT NULL,
    previous_refresh_token_hash text,
    rotated_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    shares_from_chat boolean DEFAULT false NOT NULL,
    sends_feedback boolean DEFAULT true NOT NULL
);

CREATE TABLE public.groups (
    id uuid DEFAULT uuidv7() NOT NULL,
    org_id uuid NOT NULL,
    source text NOT NULL,
    name text NOT NULL,
    CONSTRAINT groups_source CHECK ((source = 'provider'::text))
);

CREATE TABLE public.guest_access (
    diorama_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role text NOT NULL,
    invited_email text,
    granted_by uuid,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT guest_access_role CHECK ((role = ANY (ARRAY['viewer'::text, 'commenter'::text])))
);

CREATE TABLE public.invitations (
    id uuid DEFAULT uuidv7() NOT NULL,
    token_hash text NOT NULL,
    diorama_id uuid NOT NULL,
    email text NOT NULL,
    folded_email text NOT NULL,
    role text NOT NULL,
    invited_by uuid NOT NULL,
    sent_at timestamp with time zone,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT invitations_role CHECK ((role = ANY (ARRAY['viewer'::text, 'commenter'::text])))
);

CREATE VIEW public.live_dioramas AS
 SELECT id,
    org_id,
    owner_id,
    space_id,
    current_version_id,
    created_at,
    updated_at,
    archived_at,
    deleted_at
   FROM public.dioramas
  WHERE (deleted_at IS NULL);

CREATE VIEW public.live_drafts AS
 SELECT drafts.id,
    drafts.user_id,
    drafts.org_id,
    drafts.diorama_id,
    drafts.base_version_id
   FROM (public.drafts
     JOIN public.grants ON (((grants.id = drafts.grant_id) AND (grants.user_id = drafts.user_id) AND (grants.org_id = drafts.org_id))))
  WHERE ((drafts.expires_at > now()) AND (grants.expires_at > now()));

CREATE TABLE public.membership_groups (
    user_id uuid NOT NULL,
    org_id uuid NOT NULL,
    group_id uuid NOT NULL
);

CREATE TABLE public.memberships (
    user_id uuid NOT NULL,
    org_id uuid NOT NULL,
    role text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT memberships_role CHECK ((role = ANY (ARRAY['member'::text, 'admin'::text])))
);

CREATE TABLE public.org_events (
    id uuid DEFAULT uuidv7() NOT NULL,
    org_id uuid NOT NULL,
    actor_id uuid,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    detail jsonb NOT NULL
);

CREATE TABLE public.orgs (
    id uuid DEFAULT uuidv7() NOT NULL,
    slug text NOT NULL,
    name text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    kind text NOT NULL,
    CONSTRAINT orgs_kind CHECK ((kind = ANY (ARRAY['team'::text, 'personal'::text])))
);

CREATE TABLE public.users (
    id uuid DEFAULT uuidv7() NOT NULL,
    email text,
    email_verified boolean DEFAULT false NOT NULL,
    name text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE VIEW public.org_members AS
 SELECT memberships.user_id,
    memberships.org_id,
    orgs.slug,
    memberships.role,
    users.email,
    users.name,
    ARRAY( SELECT groups.name
           FROM (public.membership_groups
             JOIN public.groups ON ((groups.id = membership_groups.group_id)))
          WHERE ((membership_groups.user_id = memberships.user_id) AND (membership_groups.org_id = memberships.org_id))
          ORDER BY groups.name) AS groups
   FROM ((public.memberships
     JOIN public.users ON ((users.id = memberships.user_id)))
     JOIN public.orgs ON ((orgs.id = memberships.org_id)));

CREATE TABLE public.org_publishes (
    org_id uuid NOT NULL,
    window_start timestamp with time zone DEFAULT now() NOT NULL,
    count integer NOT NULL
);

CREATE TABLE public.orgs_to_delete (
    org_id uuid NOT NULL
);

CREATE TABLE public.page_data (
    diorama_id uuid NOT NULL,
    seq integer DEFAULT 0 NOT NULL,
    documents integer DEFAULT 0 NOT NULL,
    bytes integer DEFAULT 0 NOT NULL
);

CREATE TABLE public.page_data_writes (
    diorama_id uuid NOT NULL,
    seq integer NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    author_id text NOT NULL,
    writes integer NOT NULL
);

CREATE TABLE public.page_documents (
    diorama_id uuid NOT NULL,
    path text NOT NULL COLLATE pg_catalog."C",
    collection text NOT NULL,
    data jsonb NOT NULL,
    version integer NOT NULL,
    bytes integer NOT NULL,
    created_by text NOT NULL,
    updated_by text NOT NULL,
    created_at timestamp(3) with time zone DEFAULT now() NOT NULL,
    updated_at timestamp(3) with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.pending_consents (
    id_hash text NOT NULL,
    session_id_hash text NOT NULL,
    user_id uuid NOT NULL,
    org_id uuid NOT NULL,
    issuer text NOT NULL,
    subject text NOT NULL,
    signed_in_at timestamp with time zone NOT NULL,
    client_id text NOT NULL,
    redirect_uri text NOT NULL,
    code_challenge text NOT NULL,
    state text,
    resource text NOT NULL,
    expires_at timestamp with time zone NOT NULL
);

CREATE TABLE public.sharing_proposals (
    id uuid NOT NULL,
    diorama_id uuid NOT NULL,
    proposed_by uuid NOT NULL,
    grant_id uuid NOT NULL,
    additions jsonb NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT sharing_proposals_status CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'denied'::text])))
);

CREATE TABLE public.spaces (
    id uuid DEFAULT uuidv7() NOT NULL,
    org_id uuid NOT NULL,
    name text NOT NULL,
    audience text NOT NULL,
    group_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT spaces_audience CHECK (
CASE audience
    WHEN 'group'::text THEN (group_id IS NOT NULL)
    WHEN 'everyone'::text THEN (group_id IS NULL)
    ELSE false
END)
);

CREATE TABLE public.stored_files (
    diorama_id uuid NOT NULL,
    sha256 text NOT NULL,
    org_id uuid NOT NULL,
    size integer NOT NULL,
    reserved_at timestamp with time zone DEFAULT now(),
    deletion_lease_id uuid,
    deletion_lease_expires_at timestamp with time zone
);

CREATE TABLE public.version_files (
    version_id uuid NOT NULL,
    path text NOT NULL,
    sha256 text NOT NULL,
    size integer NOT NULL,
    content_type text NOT NULL
);

ALTER TABLE ONLY public.access_tokens
    ADD CONSTRAINT access_tokens_pkey PRIMARY KEY (token_hash);

ALTER TABLE ONLY public.account_deletions
    ADD CONSTRAINT account_deletions_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_pkey PRIMARY KEY (issuer, subject);

ALTER TABLE ONLY public.authorization_codes
    ADD CONSTRAINT authorization_codes_pkey PRIMARY KEY (code_hash);

ALTER TABLE ONLY public.browser_sessions
    ADD CONSTRAINT browser_sessions_pkey PRIMARY KEY (id_hash);

ALTER TABLE ONLY public.browser_sessions
    ADD CONSTRAINT browser_sessions_public_id_key UNIQUE (public_id);

ALTER TABLE ONLY public.comment_feeds
    ADD CONSTRAINT comment_feeds_pkey PRIMARY KEY (diorama_id);

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_diorama_id_seq_unique UNIQUE (diorama_id, seq);

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.content_bootstraps
    ADD CONSTRAINT content_bootstraps_pkey PRIMARY KEY (token_hash);

ALTER TABLE ONLY public.diorama_access
    ADD CONSTRAINT diorama_access_diorama_id_subject_user_id_unique UNIQUE NULLS NOT DISTINCT (diorama_id, subject, user_id);

ALTER TABLE ONLY public.diorama_contributors
    ADD CONSTRAINT diorama_contributors_diorama_id_user_id_kind_unique UNIQUE (diorama_id, user_id, kind);

ALTER TABLE ONLY public.diorama_files_to_delete
    ADD CONSTRAINT diorama_files_to_delete_pkey PRIMARY KEY (diorama_id);

ALTER TABLE ONLY public.diorama_pins
    ADD CONSTRAINT diorama_pins_pkey PRIMARY KEY (user_id, diorama_id);

ALTER TABLE ONLY public.diorama_versions
    ADD CONSTRAINT diorama_versions_diorama_id_id_unique UNIQUE (diorama_id, id);

ALTER TABLE ONLY public.diorama_versions
    ADD CONSTRAINT diorama_versions_diorama_id_number_unique UNIQUE (diorama_id, number);

ALTER TABLE ONLY public.diorama_versions
    ADD CONSTRAINT diorama_versions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.dioramas
    ADD CONSTRAINT dioramas_id_org_id_unique UNIQUE (id, org_id);

ALTER TABLE ONLY public.dioramas
    ADD CONSTRAINT dioramas_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.download_tokens
    ADD CONSTRAINT download_tokens_pkey PRIMARY KEY (token_hash);

ALTER TABLE ONLY public.draft_files
    ADD CONSTRAINT draft_files_pkey PRIMARY KEY (draft_id, path);

ALTER TABLE ONLY public.drafts
    ADD CONSTRAINT drafts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.drafts
    ADD CONSTRAINT drafts_token_hash_key UNIQUE (token_hash);

ALTER TABLE ONLY public.email_counts
    ADD CONSTRAINT email_counts_pkey PRIMARY KEY (counts, subject);

ALTER TABLE ONLY public.email_opt_outs
    ADD CONSTRAINT email_opt_outs_pkey PRIMARY KEY (folded_email);

ALTER TABLE ONLY public.event_subscriptions
    ADD CONSTRAINT event_subscriptions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.feedback_details
    ADD CONSTRAINT feedback_details_pkey PRIMARY KEY (report_id);

ALTER TABLE ONLY public.feedback_reports
    ADD CONSTRAINT feedback_reports_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.grants
    ADD CONSTRAINT grants_connection_hash_key UNIQUE (connection_hash);

ALTER TABLE ONLY public.grants
    ADD CONSTRAINT grants_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.grants
    ADD CONSTRAINT grants_refresh_token_hash_key UNIQUE (refresh_token_hash);

ALTER TABLE ONLY public.groups
    ADD CONSTRAINT groups_id_org_id_unique UNIQUE (id, org_id);

ALTER TABLE ONLY public.groups
    ADD CONSTRAINT groups_org_id_source_name_unique UNIQUE (org_id, source, name);

ALTER TABLE ONLY public.groups
    ADD CONSTRAINT groups_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.guest_access
    ADD CONSTRAINT guest_access_pkey PRIMARY KEY (diorama_id, user_id);

ALTER TABLE ONLY public.invitations
    ADD CONSTRAINT invitations_diorama_id_folded_email_unique UNIQUE (diorama_id, folded_email);

ALTER TABLE ONLY public.invitations
    ADD CONSTRAINT invitations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.invitations
    ADD CONSTRAINT invitations_token_hash_key UNIQUE (token_hash);

ALTER TABLE ONLY public.membership_groups
    ADD CONSTRAINT membership_groups_pkey PRIMARY KEY (user_id, org_id, group_id);

ALTER TABLE ONLY public.memberships
    ADD CONSTRAINT memberships_pkey PRIMARY KEY (user_id, org_id);

ALTER TABLE ONLY public.org_events
    ADD CONSTRAINT org_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.org_publishes
    ADD CONSTRAINT org_publishes_pkey PRIMARY KEY (org_id);

ALTER TABLE ONLY public.orgs
    ADD CONSTRAINT orgs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.orgs
    ADD CONSTRAINT orgs_slug_key UNIQUE (slug);

ALTER TABLE ONLY public.orgs_to_delete
    ADD CONSTRAINT orgs_to_delete_pkey PRIMARY KEY (org_id);

ALTER TABLE ONLY public.page_data
    ADD CONSTRAINT page_data_pkey PRIMARY KEY (diorama_id);

ALTER TABLE ONLY public.page_data_writes
    ADD CONSTRAINT page_data_writes_pkey PRIMARY KEY (diorama_id, seq);

ALTER TABLE ONLY public.page_documents
    ADD CONSTRAINT page_documents_pkey PRIMARY KEY (diorama_id, path);

ALTER TABLE ONLY public.pending_consents
    ADD CONSTRAINT pending_consents_pkey PRIMARY KEY (id_hash);

ALTER TABLE ONLY public.sharing_proposals
    ADD CONSTRAINT sharing_proposals_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.spaces
    ADD CONSTRAINT spaces_id_org_id_unique UNIQUE (id, org_id);

ALTER TABLE ONLY public.spaces
    ADD CONSTRAINT spaces_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.stored_files
    ADD CONSTRAINT stored_files_pkey PRIMARY KEY (diorama_id, sha256);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.version_files
    ADD CONSTRAINT version_files_pkey PRIMARY KEY (version_id, path);

CREATE INDEX access_tokens_expires_at_index ON public.access_tokens USING btree (expires_at);

CREATE INDEX access_tokens_grant_id_index ON public.access_tokens USING btree (grant_id);

CREATE INDEX accounts_user_id_index ON public.accounts USING btree (user_id);

CREATE INDEX authorization_codes_issuer_subject_index ON public.authorization_codes USING btree (issuer, subject);

CREATE INDEX authorization_codes_user_id_org_id_index ON public.authorization_codes USING btree (user_id, org_id);

CREATE INDEX browser_sessions_expires_at_index ON public.browser_sessions USING btree (expires_at);

CREATE INDEX browser_sessions_issuer_subject_index ON public.browser_sessions USING btree (issuer, subject);

CREATE INDEX browser_sessions_user_id_index ON public.browser_sessions USING btree (user_id);

CREATE INDEX comments_author_id_created_at_index ON public.comments USING btree (author_id, created_at);

CREATE INDEX comments_diorama_id_created_at_index ON public.comments USING btree (diorama_id, created_at);

CREATE INDEX comments_resolved_by_index ON public.comments USING btree (resolved_by);

CREATE INDEX comments_thread_id_index ON public.comments USING btree (thread_id);

CREATE INDEX comments_version_id_index ON public.comments USING btree (version_id);

CREATE INDEX content_bootstraps_expires_at_index ON public.content_bootstraps USING btree (expires_at);

CREATE INDEX content_bootstraps_grant_id_index ON public.content_bootstraps USING btree (grant_id);

CREATE INDEX content_bootstraps_session_id_hash_index ON public.content_bootstraps USING btree (session_id_hash);

CREATE INDEX content_bootstraps_user_id_org_id_index ON public.content_bootstraps USING btree (user_id, org_id);

CREATE INDEX content_bootstraps_version_id_index ON public.content_bootstraps USING btree (version_id);

CREATE INDEX diorama_access_everyone_index ON public.diorama_access USING btree (org_id, diorama_id) WHERE (subject = 'everyone'::text);

CREATE INDEX diorama_access_granted_by_index ON public.diorama_access USING btree (granted_by);

CREATE INDEX diorama_access_user_id_org_id_diorama_id_index ON public.diorama_access USING btree (user_id, org_id, diorama_id);

CREATE INDEX diorama_contributors_user_id_index ON public.diorama_contributors USING btree (user_id);

CREATE INDEX diorama_files_to_delete_org_id_index ON public.diorama_files_to_delete USING btree (org_id);

CREATE INDEX diorama_files_to_delete_requested_at_index ON public.diorama_files_to_delete USING btree (requested_at);

CREATE INDEX diorama_pins_diorama_id_index ON public.diorama_pins USING btree (diorama_id);

CREATE INDEX diorama_pins_user_id_pinned_at_index ON public.diorama_pins USING btree (user_id, pinned_at);

CREATE INDEX diorama_versions_created_by_index ON public.diorama_versions USING btree (created_by);

CREATE INDEX dioramas_archived_index ON public.dioramas USING btree (owner_id, updated_at, id) WHERE ((archived_at IS NOT NULL) AND (deleted_at IS NULL));

CREATE INDEX dioramas_deleted_index ON public.dioramas USING btree (owner_id, deleted_at, id) WHERE (deleted_at IS NOT NULL);

CREATE INDEX dioramas_listed_index ON public.dioramas USING btree (owner_id, updated_at, id) WHERE ((archived_at IS NULL) AND (deleted_at IS NULL));

CREATE INDEX dioramas_org_id_index ON public.dioramas USING btree (org_id);

CREATE INDEX dioramas_org_listed_index ON public.dioramas USING btree (org_id, updated_at, id) WHERE ((archived_at IS NULL) AND (deleted_at IS NULL));

CREATE INDEX dioramas_owner_id_index ON public.dioramas USING btree (owner_id);

CREATE INDEX dioramas_space_archived_index ON public.dioramas USING btree (space_id, updated_at, id) WHERE ((archived_at IS NOT NULL) AND (deleted_at IS NULL));

CREATE INDEX dioramas_space_deleted_index ON public.dioramas USING btree (space_id, deleted_at, id) WHERE (deleted_at IS NOT NULL);

CREATE INDEX dioramas_space_id_index ON public.dioramas USING btree (space_id);

CREATE INDEX dioramas_space_listed_index ON public.dioramas USING btree (space_id, updated_at, id) WHERE ((archived_at IS NULL) AND (deleted_at IS NULL));

CREATE INDEX download_tokens_diorama_id_index ON public.download_tokens USING btree (diorama_id);

CREATE INDEX download_tokens_expires_at_index ON public.download_tokens USING btree (expires_at);

CREATE INDEX download_tokens_grant_id_index ON public.download_tokens USING btree (grant_id);

CREATE INDEX download_tokens_user_id_org_id_index ON public.download_tokens USING btree (user_id, org_id);

CREATE INDEX download_tokens_version_id_index ON public.download_tokens USING btree (version_id);

CREATE INDEX drafts_base_version_id_index ON public.drafts USING btree (base_version_id);

CREATE INDEX drafts_diorama_id_index ON public.drafts USING btree (diorama_id);

CREATE INDEX drafts_expires_at_index ON public.drafts USING btree (expires_at);

CREATE INDEX drafts_grant_id_index ON public.drafts USING btree (grant_id);

CREATE INDEX drafts_user_id_org_id_index ON public.drafts USING btree (user_id, org_id);

CREATE INDEX event_subscriptions_diorama_id_index ON public.event_subscriptions USING btree (diorama_id);

CREATE INDEX event_subscriptions_expires_at_index ON public.event_subscriptions USING btree (expires_at);

CREATE INDEX event_subscriptions_grant_id_index ON public.event_subscriptions USING btree (grant_id);

CREATE INDEX event_subscriptions_next_attempt_at_index ON public.event_subscriptions USING btree (next_attempt_at) WHERE (suspended_at IS NULL);

CREATE INDEX event_subscriptions_user_id_org_id_index ON public.event_subscriptions USING btree (user_id, org_id);

CREATE INDEX feedback_details_expires_at_index ON public.feedback_details USING btree (expires_at);

CREATE INDEX feedback_details_user_id_index ON public.feedback_details USING btree (user_id);

CREATE INDEX feedback_reports_created_at_id_index ON public.feedback_reports USING btree (created_at, id);

CREATE INDEX grants_expires_at_index ON public.grants USING btree (expires_at);

CREATE INDEX grants_issuer_subject_index ON public.grants USING btree (issuer, subject);

CREATE INDEX grants_user_id_created_at_index ON public.grants USING btree (user_id, created_at);

CREATE INDEX guest_access_granted_by_index ON public.guest_access USING btree (granted_by);

CREATE INDEX guest_access_user_id_diorama_id_index ON public.guest_access USING btree (user_id, diorama_id);

CREATE INDEX invitations_expires_at_index ON public.invitations USING btree (expires_at);

CREATE INDEX invitations_invited_by_index ON public.invitations USING btree (invited_by);

CREATE INDEX membership_groups_group_id_index ON public.membership_groups USING btree (group_id);

CREATE INDEX memberships_org_id_index ON public.memberships USING btree (org_id);

CREATE INDEX org_events_actor_id_index ON public.org_events USING btree (actor_id);

CREATE INDEX org_events_org_id_created_at_id_index ON public.org_events USING btree (org_id, created_at, id);

CREATE INDEX page_documents_diorama_id_collection_path_index ON public.page_documents USING btree (diorama_id, collection, path);

CREATE INDEX page_documents_diorama_id_updated_by_bytes_index ON public.page_documents USING btree (diorama_id, updated_by, bytes);

CREATE INDEX pending_consents_issuer_subject_index ON public.pending_consents USING btree (issuer, subject);

CREATE INDEX pending_consents_session_id_hash_index ON public.pending_consents USING btree (session_id_hash);

CREATE INDEX pending_consents_user_id_index ON public.pending_consents USING btree (user_id);

CREATE INDEX sharing_proposals_diorama_id_index ON public.sharing_proposals USING btree (diorama_id);

CREATE INDEX sharing_proposals_expires_at_index ON public.sharing_proposals USING btree (expires_at);

CREATE INDEX sharing_proposals_grant_id_index ON public.sharing_proposals USING btree (grant_id);

CREATE INDEX sharing_proposals_proposed_by_index ON public.sharing_proposals USING btree (proposed_by);

CREATE INDEX spaces_group_id_index ON public.spaces USING btree (group_id);

CREATE INDEX spaces_org_id_index ON public.spaces USING btree (org_id);

CREATE INDEX stored_files_org_id_index ON public.stored_files USING btree (org_id);

CREATE INDEX stored_files_reserved_at_index ON public.stored_files USING btree (reserved_at) WHERE (reserved_at IS NOT NULL);

CREATE INDEX users_lower_email_index ON public.users USING btree (lower(email));

CREATE TRIGGER diorama_access_removed AFTER DELETE ON public.diorama_access REFERENCING OLD TABLE AS removed FOR EACH STATEMENT EXECUTE FUNCTION public.raise_access_version();

ALTER TABLE ONLY public.access_tokens
    ADD CONSTRAINT access_tokens_grant_id_grants_id_fkey FOREIGN KEY (grant_id) REFERENCES public.grants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.account_deletions
    ADD CONSTRAINT account_deletions_user_id_users_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_user_id_users_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.authorization_codes
    ADD CONSTRAINT "authorization_codes_AKqMRE9rCDAY_fkey" FOREIGN KEY (user_id, org_id) REFERENCES public.memberships(user_id, org_id) ON DELETE CASCADE;

ALTER TABLE ONLY public.authorization_codes
    ADD CONSTRAINT authorization_codes_issuer_subject_accounts_issuer_subject_fkey FOREIGN KEY (issuer, subject) REFERENCES public.accounts(issuer, subject) ON DELETE CASCADE;

ALTER TABLE ONLY public.browser_sessions
    ADD CONSTRAINT browser_sessions_issuer_subject_accounts_issuer_subject_fkey FOREIGN KEY (issuer, subject) REFERENCES public.accounts(issuer, subject) ON DELETE CASCADE;

ALTER TABLE ONLY public.browser_sessions
    ADD CONSTRAINT browser_sessions_user_id_org_id_memberships_user_id_org_id_fkey FOREIGN KEY (user_id, org_id) REFERENCES public.memberships(user_id, org_id) ON DELETE CASCADE;

ALTER TABLE ONLY public.comment_feeds
    ADD CONSTRAINT comment_feeds_diorama_id_dioramas_id_fkey FOREIGN KEY (diorama_id) REFERENCES public.dioramas(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_author_id_users_id_fkey FOREIGN KEY (author_id) REFERENCES public.users(id);

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_diorama_id_dioramas_id_fkey FOREIGN KEY (diorama_id) REFERENCES public.dioramas(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_diorama_id_version_id_fkey FOREIGN KEY (diorama_id, version_id) REFERENCES public.diorama_versions(diorama_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_resolved_by_users_id_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_thread_id_comments_id_fkey FOREIGN KEY (thread_id) REFERENCES public.comments(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.content_bootstraps
    ADD CONSTRAINT "content_bootstraps_Ba7e9edpBnRP_fkey" FOREIGN KEY (user_id, org_id) REFERENCES public.memberships(user_id, org_id) ON DELETE CASCADE;

ALTER TABLE ONLY public.content_bootstraps
    ADD CONSTRAINT content_bootstraps_diorama_id_version_id_fkey FOREIGN KEY (diorama_id, version_id) REFERENCES public.diorama_versions(diorama_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.content_bootstraps
    ADD CONSTRAINT "content_bootstraps_gEiaLsVhIlKD_fkey" FOREIGN KEY (session_id_hash) REFERENCES public.browser_sessions(id_hash) ON DELETE CASCADE;

ALTER TABLE ONLY public.content_bootstraps
    ADD CONSTRAINT content_bootstraps_grant_id_grants_id_fkey FOREIGN KEY (grant_id) REFERENCES public.grants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.diorama_access
    ADD CONSTRAINT diorama_access_diorama_id_org_id_dioramas_id_org_id_fkey FOREIGN KEY (diorama_id, org_id) REFERENCES public.dioramas(id, org_id) ON DELETE CASCADE;

ALTER TABLE ONLY public.diorama_access
    ADD CONSTRAINT diorama_access_granted_by_users_id_fkey FOREIGN KEY (granted_by) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.diorama_access
    ADD CONSTRAINT diorama_access_user_id_org_id_memberships_user_id_org_id_fkey FOREIGN KEY (user_id, org_id) REFERENCES public.memberships(user_id, org_id) ON DELETE CASCADE;

ALTER TABLE ONLY public.diorama_contributors
    ADD CONSTRAINT diorama_contributors_diorama_id_dioramas_id_fkey FOREIGN KEY (diorama_id) REFERENCES public.dioramas(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.diorama_contributors
    ADD CONSTRAINT diorama_contributors_user_id_users_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.diorama_files_to_delete
    ADD CONSTRAINT diorama_files_to_delete_org_id_orgs_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id);

ALTER TABLE ONLY public.diorama_pins
    ADD CONSTRAINT diorama_pins_diorama_id_dioramas_id_fkey FOREIGN KEY (diorama_id) REFERENCES public.dioramas(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.diorama_pins
    ADD CONSTRAINT diorama_pins_user_id_users_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.diorama_versions
    ADD CONSTRAINT diorama_versions_created_by_users_id_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.diorama_versions
    ADD CONSTRAINT diorama_versions_diorama_id_dioramas_id_fkey FOREIGN KEY (diorama_id) REFERENCES public.dioramas(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.dioramas
    ADD CONSTRAINT dioramas_org_id_orgs_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id);

ALTER TABLE ONLY public.dioramas
    ADD CONSTRAINT dioramas_owner_id_users_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id);

ALTER TABLE ONLY public.dioramas
    ADD CONSTRAINT dioramas_space_id_org_id_spaces_id_org_id_fkey FOREIGN KEY (space_id, org_id) REFERENCES public.spaces(id, org_id);

ALTER TABLE ONLY public.download_tokens
    ADD CONSTRAINT download_tokens_diorama_id_dioramas_id_fkey FOREIGN KEY (diorama_id) REFERENCES public.dioramas(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.download_tokens
    ADD CONSTRAINT download_tokens_diorama_id_version_id_fkey FOREIGN KEY (diorama_id, version_id) REFERENCES public.diorama_versions(diorama_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.download_tokens
    ADD CONSTRAINT download_tokens_grant_id_grants_id_fkey FOREIGN KEY (grant_id) REFERENCES public.grants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.download_tokens
    ADD CONSTRAINT download_tokens_user_id_org_id_memberships_user_id_org_id_fkey FOREIGN KEY (user_id, org_id) REFERENCES public.memberships(user_id, org_id) ON DELETE CASCADE;

ALTER TABLE ONLY public.draft_files
    ADD CONSTRAINT draft_files_draft_id_drafts_id_fkey FOREIGN KEY (draft_id) REFERENCES public.drafts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.drafts
    ADD CONSTRAINT drafts_diorama_id_base_version_id_fkey FOREIGN KEY (diorama_id, base_version_id) REFERENCES public.diorama_versions(diorama_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.drafts
    ADD CONSTRAINT drafts_grant_id_grants_id_fkey FOREIGN KEY (grant_id) REFERENCES public.grants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.drafts
    ADD CONSTRAINT drafts_user_id_org_id_memberships_user_id_org_id_fkey FOREIGN KEY (user_id, org_id) REFERENCES public.memberships(user_id, org_id) ON DELETE CASCADE;

ALTER TABLE ONLY public.event_subscriptions
    ADD CONSTRAINT "event_subscriptions_2z9EIUXeXHpJ_fkey" FOREIGN KEY (user_id, org_id) REFERENCES public.memberships(user_id, org_id) ON DELETE CASCADE;

ALTER TABLE ONLY public.event_subscriptions
    ADD CONSTRAINT event_subscriptions_diorama_id_dioramas_id_fkey FOREIGN KEY (diorama_id) REFERENCES public.dioramas(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.event_subscriptions
    ADD CONSTRAINT event_subscriptions_grant_id_grants_id_fkey FOREIGN KEY (grant_id) REFERENCES public.grants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.feedback_details
    ADD CONSTRAINT feedback_details_report_id_feedback_reports_id_fkey FOREIGN KEY (report_id) REFERENCES public.feedback_reports(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.feedback_details
    ADD CONSTRAINT feedback_details_user_id_users_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.grants
    ADD CONSTRAINT grants_issuer_subject_accounts_issuer_subject_fkey FOREIGN KEY (issuer, subject) REFERENCES public.accounts(issuer, subject) ON DELETE CASCADE;

ALTER TABLE ONLY public.grants
    ADD CONSTRAINT grants_user_id_org_id_memberships_user_id_org_id_fkey FOREIGN KEY (user_id, org_id) REFERENCES public.memberships(user_id, org_id) ON DELETE CASCADE;

ALTER TABLE ONLY public.groups
    ADD CONSTRAINT groups_org_id_orgs_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.guest_access
    ADD CONSTRAINT guest_access_diorama_id_dioramas_id_fkey FOREIGN KEY (diorama_id) REFERENCES public.dioramas(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.guest_access
    ADD CONSTRAINT guest_access_granted_by_users_id_fkey FOREIGN KEY (granted_by) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.guest_access
    ADD CONSTRAINT guest_access_user_id_users_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.invitations
    ADD CONSTRAINT invitations_diorama_id_dioramas_id_fkey FOREIGN KEY (diorama_id) REFERENCES public.dioramas(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.invitations
    ADD CONSTRAINT invitations_invited_by_users_id_fkey FOREIGN KEY (invited_by) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.membership_groups
    ADD CONSTRAINT "membership_groups_F068DaKRJLI9_fkey" FOREIGN KEY (user_id, org_id) REFERENCES public.memberships(user_id, org_id) ON DELETE CASCADE;

ALTER TABLE ONLY public.membership_groups
    ADD CONSTRAINT membership_groups_group_id_org_id_groups_id_org_id_fkey FOREIGN KEY (group_id, org_id) REFERENCES public.groups(id, org_id) ON DELETE CASCADE;

ALTER TABLE ONLY public.memberships
    ADD CONSTRAINT memberships_org_id_orgs_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id);

ALTER TABLE ONLY public.memberships
    ADD CONSTRAINT memberships_user_id_users_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.org_events
    ADD CONSTRAINT org_events_actor_id_users_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.org_events
    ADD CONSTRAINT org_events_org_id_orgs_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.org_publishes
    ADD CONSTRAINT org_publishes_org_id_orgs_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.orgs_to_delete
    ADD CONSTRAINT orgs_to_delete_org_id_orgs_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.page_data
    ADD CONSTRAINT page_data_diorama_id_dioramas_id_fkey FOREIGN KEY (diorama_id) REFERENCES public.dioramas(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.page_data_writes
    ADD CONSTRAINT page_data_writes_diorama_id_page_data_diorama_id_fkey FOREIGN KEY (diorama_id) REFERENCES public.page_data(diorama_id) ON DELETE CASCADE;

ALTER TABLE ONLY public.page_documents
    ADD CONSTRAINT page_documents_diorama_id_page_data_diorama_id_fkey FOREIGN KEY (diorama_id) REFERENCES public.page_data(diorama_id) ON DELETE CASCADE;

ALTER TABLE ONLY public.pending_consents
    ADD CONSTRAINT pending_consents_issuer_subject_accounts_issuer_subject_fkey FOREIGN KEY (issuer, subject) REFERENCES public.accounts(issuer, subject) ON DELETE CASCADE;

ALTER TABLE ONLY public.pending_consents
    ADD CONSTRAINT pending_consents_session_id_hash_browser_sessions_id_hash_fkey FOREIGN KEY (session_id_hash) REFERENCES public.browser_sessions(id_hash) ON DELETE CASCADE;

ALTER TABLE ONLY public.pending_consents
    ADD CONSTRAINT pending_consents_user_id_org_id_memberships_user_id_org_id_fkey FOREIGN KEY (user_id, org_id) REFERENCES public.memberships(user_id, org_id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sharing_proposals
    ADD CONSTRAINT sharing_proposals_diorama_id_dioramas_id_fkey FOREIGN KEY (diorama_id) REFERENCES public.dioramas(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sharing_proposals
    ADD CONSTRAINT sharing_proposals_grant_id_grants_id_fkey FOREIGN KEY (grant_id) REFERENCES public.grants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sharing_proposals
    ADD CONSTRAINT sharing_proposals_proposed_by_users_id_fkey FOREIGN KEY (proposed_by) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.spaces
    ADD CONSTRAINT spaces_group_id_org_id_groups_id_org_id_fkey FOREIGN KEY (group_id, org_id) REFERENCES public.groups(id, org_id);

ALTER TABLE ONLY public.spaces
    ADD CONSTRAINT spaces_org_id_orgs_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.stored_files
    ADD CONSTRAINT stored_files_org_id_orgs_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id);

ALTER TABLE ONLY public.version_files
    ADD CONSTRAINT version_files_version_id_diorama_versions_id_fkey FOREIGN KEY (version_id) REFERENCES public.diorama_versions(id) ON DELETE CASCADE;

GRANT SELECT(id_hash) ON TABLE public.browser_sessions TO diorama_content;

GRANT SELECT(user_id) ON TABLE public.browser_sessions TO diorama_content;

GRANT SELECT(org_id) ON TABLE public.browser_sessions TO diorama_content;

GRANT SELECT(expires_at) ON TABLE public.browser_sessions TO diorama_content;

GRANT SELECT,DELETE ON TABLE public.content_bootstraps TO diorama_content;

GRANT SELECT(diorama_id) ON TABLE public.diorama_access TO diorama_content;

GRANT SELECT(subject) ON TABLE public.diorama_access TO diorama_content;

GRANT SELECT(user_id) ON TABLE public.diorama_access TO diorama_content;

GRANT SELECT(role) ON TABLE public.diorama_access TO diorama_content;

GRANT INSERT ON TABLE public.diorama_contributors TO diorama_content;

GRANT SELECT ON TABLE public.diorama_versions TO diorama_content;

GRANT SELECT(id) ON TABLE public.dioramas TO diorama_content;

GRANT SELECT(org_id) ON TABLE public.dioramas TO diorama_content;

GRANT SELECT ON TABLE public.download_tokens TO diorama_content;

GRANT SELECT ON TABLE public.draft_files TO diorama_content;

GRANT SELECT(id) ON TABLE public.grants TO diorama_content;

GRANT SELECT(user_id) ON TABLE public.grants TO diorama_content;

GRANT SELECT(org_id) ON TABLE public.grants TO diorama_content;

GRANT SELECT(expires_at) ON TABLE public.grants TO diorama_content;

GRANT SELECT(diorama_id) ON TABLE public.guest_access TO diorama_content;

GRANT SELECT(user_id) ON TABLE public.guest_access TO diorama_content;

GRANT SELECT(role) ON TABLE public.guest_access TO diorama_content;

GRANT SELECT ON TABLE public.live_dioramas TO diorama_content;

GRANT SELECT ON TABLE public.live_drafts TO diorama_content;

GRANT SELECT(user_id) ON TABLE public.membership_groups TO diorama_content;

GRANT SELECT(group_id) ON TABLE public.membership_groups TO diorama_content;

GRANT SELECT(user_id) ON TABLE public.memberships TO diorama_content;

GRANT SELECT(org_id) ON TABLE public.memberships TO diorama_content;

GRANT SELECT(id) ON TABLE public.orgs TO diorama_content;

GRANT SELECT(kind) ON TABLE public.orgs TO diorama_content;

GRANT SELECT(id) ON TABLE public.users TO diorama_content;

GRANT SELECT(name) ON TABLE public.users TO diorama_content;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.page_data TO diorama_content;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.page_data_writes TO diorama_content;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.page_documents TO diorama_content;

GRANT SELECT(id) ON TABLE public.spaces TO diorama_content;

GRANT SELECT(audience) ON TABLE public.spaces TO diorama_content;

GRANT SELECT(group_id) ON TABLE public.spaces TO diorama_content;

GRANT SELECT ON TABLE public.version_files TO diorama_content;
