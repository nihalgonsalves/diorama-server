# Security model

A page runs code written by its editors with the rights of whoever opens it. We
[isolate each version](./frame-architecture.md) in a sandbox on a separate origin and limit it to
one diorama. **Editors can read anything you enter**, including data hidden from other viewers.

We trust the server operator, the sign-in provider and its admins, and Cloudflare on Workers. We
treat other sites, anonymous visitors, the next person using a shared browser and anyone with a
stolen token as potential attackers. We trust members only within their roles and apps only within
the access you grant. Even your own agent can be misled.

## Who can do what?

Only people with a role can read or change a diorama.

| On a diorama                                | Viewer | Commenter | Editor | Manager | Owner |
| ------------------------------------------- | :----: | :-------: | :----: | :-----: | :---: |
| Open it and read comments                   |   ✓    |     ✓     |   ✓    |    ✓    |   ✓   |
| Comment, and resolve threads they started   |        |     ✓     |   ✓    |    ✓    |   ✓   |
| Publish versions, and resolve any thread    |        |           |   ✓    |    ✓    |   ✓   |
| Archive, delete and restore it              |        |           |        |    ✓    |   ✓   |
| Read and change page data limited to owners |        |           |        |    ✓    |   ✓   |
| Clear a person's private page data          |        |           |        |    ✓    |   ✓   |
| Move it to a space or their own library     |        |           |        |    ✓    |   ✓   |
| Share it, or delete it permanently          |        |           |        |         |   ✓   |

One person or one space owns a diorama. If a space owns it, everyone who can use the space is a
manager and nobody has the owner role. External guests can only be viewers or commenters.

A page's own rules decide who else can read and change its data. The server gives a person's private
page data to nobody else, not even the owner. But the page's code can read it when that person opens
the page, so its editors can too.

If nobody restores a deleted diorama, the server deletes it permanently at the end of the retention
period.

- **Sharing.** People can share only their own dioramas: in their browser, or through an app that
  they allowed to share after asking them in chat. The first signed-in account to accept an
  invitation gets access, even if someone forwarded it. For that reason, the app sends the link only
  by email and never shows it to the owner. The owner can see who accepted and revoke access.
- **Consent.** An MCP app gets access only after you click Allow. Sharing and moving from chat need
  a separate checkbox, which starts unticked.
- **Spaces.** Anyone in a team org can create a space, for everyone in the org or for one of their
  own groups. Everyone who can use the space is a manager of its dioramas. People can see the name,
  audience and number of dioramas of the spaces they can use, the number of people in the org, and
  the names and sizes of their own groups. A person who isn't an admin can create 20 spaces an hour.
  Creating or changing a space needs a browser session on the app origin; apps can't do it. Any app
  that you connect can see what you can see about spaces, and can list the dioramas in the ones you
  can use.
- **Moving.** People can move a diorama that they own or manage to a space they can use, or to their
  own library. This needs a browser session on the app origin, with one exception: an app that you
  allowed to share and move from chat can move your own dioramas into a space. A move ends all other
  sharing, including invitations and pending proposals. Everyone in the new space can read its
  comments, old versions and page data limited to owners. Whoever moves a diorama to their own
  library becomes its owner, so they can share it or delete it permanently. The activity log doesn't
  record moves.
- **Admins.** In a team org, admins can also create a space for any group, rename spaces, and choose
  who can use each one. Everyone they choose is a manager of the space's dioramas. Admins can see
  every space's name, audience and number of dioramas, and the names and sizes of groups. Being an
  admin doesn't let them open a space's dioramas, but they can give themselves access by changing
  the audience to one that they are in. The activity log marks that change. Personal orgs have no
  admin pages.
- **Activity log.** It records who created or renamed a space or changed its audience, and when.
  Space and group names are the ones used at that time. The person's name and email are their
  current ones from the sign-in provider. Admins can read the log. The app has no way to edit or
  delete entries, but whoever operates the database can. Changes to who is in a group happen at the
  provider and aren't recorded.
- **Marked text.** Agents can tell which text others wrote. If an app lets its model comment through
  the view, those comments appear as your own.

Sharing or moving a diorama requires a session on the app origin, unless its owner lets the app do
it from chat. At `/mcp`, a bearer token identifies the app's grant. Neither an answer to an MCP
elicitation nor a host's approval prompt proves to the server that the owner agreed to a particular
change.

We rely on an app that may share and move from chat to ask you first. Without asking, it or anyone
with its token could give people access to your dioramas as viewers or commenters, or move your
dioramas as described below. So could a misled agent, if the app answers prompts for you or lets its
model use the chat view's tools.

- **`single`.** They could share with members of your org, or everyone in it, but not with guests.
  They could also move your own dioramas into any space you can use. That ends all other sharing and
  makes everyone in the space a manager. Any of them could then move the diorama to their own
  library, which ends your access, and delete it permanently. The app can also find out who is a
  member.
- **`hosted`.** They could email invitations to anyone in your name, within the daily limits. The
  app isn't told whether an email was sent or who accepted.

Except by moving a diorama, none of them can make anyone an editor, or lower or remove access. To
end the permission, disconnect the app. People who already have access keep it, and invitations
already sent still work, until you remove them. Disconnecting doesn't undo a move.

A misled agent can publish, comment, change page data, and delete or restore dioramas within your
role. Unless its app may share and move from chat, it can only ask you to do either. It can
permanently delete your comments but other people's replies survive. Unless you restore a deleted
diorama, the server permanently deletes it and everyone's comments and page data after
[`DELETED_RETENTION_DAYS`](environment.md) (default 30).

In `hosted`, deleting your account is irreversible. Confirmation at Google or GitHub may take only
one click. Other people's dioramas keep your shared page data without your name.

## When does access end?

Once a session, app grant or role ends, the next request fails. Open pages stop within about a
minute. A page data write already underway can finish, with no fixed deadline.

When an admin changes a space's audience, people who lose access through it can't open its dioramas
or make new changes once the save finishes. Pages they have open stop within about a minute. Access
that they have through other sharing stays. Someone removed as an admin or from a group at the
sign-in provider can keep the admin role or the group's access for as long as access can last in
`single`, described below.

When someone moves a diorama, people who lose access can't open it or make new changes once the move
finishes. Pages they have open stop within about a minute.

What's already on screen can stay there until someone reloads or closes the page, so people don't
lose unsaved work.

Losing access at the sign-in provider has different consequences.

- **`single`.** The app and MCP clients can keep access for about an hour, or up to 24 hours during
  a provider outage. If the provider issued no refresh token, or its last answer to a check had no
  ID token, access can last up to 30 days. A page that is already open can keep using its page data
  for up to 12 hours if the app isn't open too.
- **`hosted`.** We check Google or GitHub only at sign-in. Losing the account or revoking access
  there leaves browsers and apps connected until 30 days of inactivity, sign-out or disconnection.

Comment webhooks can continue for up to 24 hours without a provider check.

**Stolen MCP tokens.** An access token lasts an hour. Pages opened with it can stay open another 12
hours unless you disconnect the app. Reusing a replaced refresh token revokes access for both
parties. Theft can go undetected if the app stops refreshing or the thief always refreshes within a
minute of it. [`MCP_GRANT_MAX_DAYS`](environment.md) can cap that exposure.

## What can a page reach?

- **Isolation.** A page can't act as you in the app, another diorama or the chat.
- **No leaks.** Pages can send data out only through approved CDNs, links and navigation, with two
  known browser exceptions. Safari allows arbitrary destinations via WebRTC and
  `<link rel="preconnect">`. Chromium before 152 also allows WebRTC.

## What depends on the deployment?

**Stolen database.** All content is readable. The database contains no usable sign-ins or tokens.

With PostgreSQL, the database independently restricts what the content server can read and write.
SQLite and [Workers](workers.md) rely on application-level enforcement.

**Private network.** Blocking server requests to private addresses depends on the
[egress proxy](deployment.md). On Workers, Cloudflare blocks them.

**Availability.** No one person should be able to stop the server for everyone. We can't yet
guarantee this.

- Storage and publishing are unlimited in `single`. In `hosted`, one person can create multiple
  accounts to exceed personal organisation limits.
- Each non-owner can fill only part of a diorama's page data. Several people together can fill it.
  The owner, or anyone in the space, can clear an individual's data.
- Workers count simultaneous requests and open pages per instance, so users can exceed those limits.
  A heavy search can stall a diorama for about a second and sometimes affect others.
