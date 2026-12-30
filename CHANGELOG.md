# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [0.24.0] - 2026-12-30

### Added

- In cloud mode the control plane can delete a locked organization with all its
  records and its files in the app's storage. A dry run reports beforehand what
  would be deleted and what speaks against it. A storage bucket the organization
  connected itself is not touched. See `docs/DEPLOYMENT.md`.

### Changed

- In cloud mode organizations can no longer be deleted in the settings or through
  `DELETE /api/organizations/{id}`. Self-hosted installations are unchanged.
- The names of newly uploaded files in storage start with the id of the
  organization.
- The activity log has indexes on author and organization, so pages and deletions
  that look for the entries of a person are faster.

### Fixed

- 0.23.0 could not be deployed to Vercel projects without Fluid Compute, the
  default before April 2025, because the export may run for five minutes.
  `vercel.json` now turns it on.

### Migration

- Adds the empty table `organization_purges` and two indexes on `audit_logs`. The
  indexes are built during the deployment and block writes to the activity log
  meanwhile, which takes seconds for a million entries.

## [0.23.0] - 2026-12-30

### Added

- Export everything: administrators can download all records of their
  organization as JSON files and all uploaded files as ZIP archives, under
  Admin > GDPR Management. It also works while the organization is read-only or
  locked, from the Organization Suspended page. Passwords and access keys are not
  included, licence keys are. The format is described in `docs/DATA_EXPORT.md`.
- `scripts/export-organization.ts` writes the same archives into a folder, for an
  organization whose administrators can no longer sign in.

### Changed

- A download from S3-compatible storage ends after 30 seconds or 64 MB, so a slow
  or broken storage no longer holds a request open.

### Fixed

- The personal data export contains report schedules that a person created before
  they joined their organization.

## [0.22.4] - 2026-12-29

### Fixed

- Installations whose database schema is not `public` (the default is
  `assettool`) work again. The production build stopped after the migrations at
  the licence key script, and check-outs, status changes, requests, automation
  rules on asset changes and the search in personal data failed.
- The fast text search also works with such a schema. It fell back to the slower
  search without a sign.
- The licence key script respects `DATABASE_SSL`, like the app.
- The Docker image keeps the `DB_SCHEMA` it was built with when it runs.

## [0.22.3] - 2026-12-26

### Changed

- The documentation describes how to set up a hosted (cloud mode) environment on
  Vercel, including an encrypted and verified database connection.
- The README, `.env.example` and the in-app help no longer list Amazon SES as a
  mail provider. It is not implemented.

### Fixed

- The organization created by `/setup` gets the default status types, categories
  and label template, like every organization created later.

## [0.22.1] - 2026-12-25

### Changed

- A person's page, the user API with an id and the export of users follow the
  same department limit as the user list.
- An ended session stops working at once instead of within a minute.
- The audit log keeps where a webhook points to, not its whole address. Entries
  that are already there are shortened by a migration.
- Answers after saving purchase requests, approvals, reservations and maintenance
  name people without their email address.
- The status workflow API accepts the two statuses of a rule and refuses other
  fields. `requiredRole` and `notifyOnTransition` were stored but had no effect.

### Fixed

- Someone without a department who searches the user list no longer finds
  themselves for every search text.
- The menus show the first name of the signed-in person, and a new name right
  after saving the own profile.
- Removing a person's data also covers log entries that are written while the
  removal runs, and says so if they could not be checked.

## [0.22.0] - 2026-12-24

### Changed

- The audit log can undo updates of assets, accessories, licences, consumables
  and components, for people who may edit the item. Only the fields that change
  wrote are set back, under the same rules as an edit, and nothing is written if
  one of them was changed again since. Licence keys are not restored.
- The button under Label Templates is called Go to Assets and says how to print
  labels there.
- "EULA accepted" is no longer offered as a webhook event. Webhooks that
  subscribe to it can still be edited.
- Required custom fields have to be filled in when an asset, accessory,
  consumable, licence or component is saved in its form, and values are checked
  by type. Imports and API requests without custom fields work as before.
- The address a licence is registered to shows only to administrators and people
  who may view users, assign licences or edit them: in lists, detail pages, the
  dashboard, histories, kits, exports, searches and the API. Others find no
  licence by that address. The request button of a licence follows whether it is
  assigned to a person.

### Fixed

- Lists, ticket overviews, the ticket board, the audit campaigns and the licence
  and accessory pages show dates in the reader's own format and time zone
  without a second render, and expiry, purchase and due dates keep their
  calendar day in every time zone.
- The reservation calendar is drawn in the browser, with the reader's month
  names and today.
- The buttons on a kit's page are reachable on a narrow screen, and long values
  in a history wrap there instead of covering their labels.
- The Reports page shows its export buttons to people who may export reports.
- On the dashboard, Recent Activity shows to people who may view audit logs, and
  Assets by Status shows the distribution itself, to people who may view assets.
- Reminders about expiring access, licences, warranties, maintenance, low stock
  and overdue assets go out once, also when the daily jobs run several times at
  the same moment.
- What the application does by itself, such as a status change by an automation
  rule, directory provisioning or the end of temporary access, shows in the audit
  log, the histories, the compliance report and the personal data export of its
  organization, marked as done by the system. A rule's status change names the
  rule and both statuses and can be undone.
- Undoing a status change that an automation rule made starts no rules, so the
  asset keeps the earlier status.
- Changes of custom fields show in the history with the old and new value, and
  undoing an update sets them back too.
- A ticket that an automation rule creates shows in the audit log, and the
  administrators are told about it like about any new ticket.
- The audit coverage on the compliance page counts only items of the inventory
  and is at most 100 percent.
- The audit log now records tickets, comments, maintenance work and every
  assignment and return. The history of an item and of a person shows these
  assignments with names.
- On a phone the audit scan lists show the full item row: name and tag, with the
  buttons on a line of their own.
- A completed audit keeps the names and tags the assets had when it was
  completed.
- During a scan an item whose asset was deleted says so, in the list and when
  its tag is typed in.
- A comment on a ticket shows as a comment in the history instead of as a new
  ticket.
- A component handed out with a kit is recorded on the asset it goes into, not
  in the history of the person.
- Deleting an asset keeps its audit entries with name, tag and result, so the
  figures of completed campaigns stay as they were.
- Completing an audit asks first, says how many items were not scanned and
  marks them as missing. During a scan an item can be marked as moved, with the
  location where it was found, or as missing. A completed campaign no longer
  changes.
- Audit campaigns and asset templates offer locations, categories and the
  other references by name instead of asking for internal ids, and a campaign
  switched back to all assets can be created.
- Monthly, quarterly and yearly maintenance keeps the day it started with: a
  series on the 31st returns to the 31st after a shorter month.
- Overdue maintenance is announced by email to the assigned person, or to the
  administrators when nobody is assigned, and then weekly until it is done.
- Maintenance due today shows as due today instead of overdue.
- The navigation leads to the tickets of the application (My Tickets, also in
  the mobile menu), and administrators find Ticket Management there. The
  Freshdesk page lists its tickets again and is linked from My Tickets.
- An open ticket window shows new comments and changes as soon as they are
  saved, and picks up replies from others when you come back to it.
- Ticket Management has a column for cancelled tickets, and a ticket with an
  unknown status appears under New.
- A workflow rule that changes a status checks it against the status the asset
  has at that moment.
- The history of accessories, licences and components names statuses, models,
  categories, locations and people instead of showing their IDs.
- Saving a component that somebody else changed in the meantime asks to reload,
  like the other items do.
- The history of licences, consumables and components shows the old and new
  values of an edit.
- Advanced search applies every filter, also two on the same field. Date
  filters compare whole days (UTC), and custom number and date fields compare as
  numbers and dates.
- The cost breakdown report adds up categories that share a name.
- Report subscriptions go by calendar days (UTC): a daily report goes out on
  every run of the job, a weekly one on the same weekday and a monthly one once a
  month, also after the job ran early, late or not at all for a while.
- DYMO Connect is reachable from the app, so DYMO label printers can be found.
- A link to a filtered list opens with its own filters; a default saved view
  applies only when the address has none.
- Dates in the history of an item and on a person's page no longer make the page
  render a second time when the browser is in another time zone than the server.
- A report subscription is sent once per due day, also when two runs of the job
  overlap.
- Older history entries that list only the changed field names no longer show
  them as changed values.
- Advanced search answers a number or date too large to compare with a message
  that names the field.
- History timelines name the people who got or returned an item only to those who
  may view users, hand out that item or view audit logs, and always for your own
  items. Maintenance appears with the right to edit assets, and other kinds of
  records show their details only with the right to view audit logs.
- Webhooks now receive asset assigned and unassigned, licence expiring, LDAP
  sync completed and SSO sign-in events.
- Rules for Asset Status Change run after every change of an asset's status,
  however it is made. Changes made by a rule start no further rules.
- Automation rules act once per record and due date, and again for low stock
  after it has recovered. A failed action is tried again on the next run.
- Automation rules collect what each action needs and send mails, notify a
  person, change a status, create a ticket or post to a chosen webhook. Older
  rules with missing details are marked as incomplete until they are edited.
  An action whose chosen record is gone is marked and skipped; the others run.
- An automation rule counts a run only when something was done, and shows its
  last error in the list.
- Custom fields are on the create and edit forms and detail pages of all five
  kinds and in Advanced Search, and their values are deleted with the item.
- Admin Settings, Depreciation lists every asset category, so each can get a
  method, useful life and salvage value.
- Depreciation counts from the purchase date in every place, the forecast uses
  the category's method and double declining balance ends at the salvage value.
- Item requests that are approved or confirmed as returned, and a licence's
  assigned user set in the licence form, show in the history of the person.
- Custom fields that share a name are each recorded in the history and set back
  by undo.
- Date fields in a history, and every date on the detail pages of assets,
  components, consumables, people and audit campaigns, show in the reader's
  format and time zone.
- The maintenance list shows each due date on its calendar day in every time
  zone.
- The purchase request list shows the estimated total of each request, its
  buttons fit a phone, and goods receipts are numbered in the order the goods
  arrived.
- Assigning and unassigning on a user's page says why it did not work, and a
  licence without a key has a readable name there.
- The message after asking to return an item stays on screen.
- The user list shows creation and change dates in the reader's own format.
- Custom fields are no longer offered for kits, which do not show them.
  Existing ones can still be deleted.
- A monthly report subscription returns to its own day after a shorter month.
  Existing ones that had moved go back to the day they started on.
- A locked-out organization receives no licence expiring events.
- Many people behind one internet connection no longer lose their name and parts
  of the menu for a moment. Attempts to sign in stay limited.
- Mails queued by scheduled automation rules are sent by the same run.
- Deleting an asset that was just deleted answers that it was not found.

## [0.21.10] - 2026-12-24

### Changed

- Every new account needs an email address, in the user form and in the API. The
  CSV import still accepts users without one.
- "Invite only" now sends the user a link to set a password, the same link the
  other modes send.

### Fixed

- CSV import reads quoted fields with quotes and line breaks correctly, and files saved as Windows-1252 or UTF-16 keep their umlauts.
- CSV import reads German and ISO numbers, dates and yes/no values. A value that could mean two things is refused instead of guessed, and every failed row names its row number and field.
- CSV import keeps the minimum quantity of consumables.
- CSV import asks which manufacturer, supplier, category and other references imported items get, instead of picking the first ones.
- Imported records show up in the lists right away.
- The CSV export of the Reports page keeps names with quotes and commas in one column, writes dates as YYYY-MM-DD and leaves a missing price empty.
- A CSV export of the app can be imported again: values that start like a formula come back unchanged.
- The export endpoint asks for a sign-in before it checks its parameters.
- The audit log export contains every entry that matches the filters, not only the page on screen. It holds up to 10,000 entries and says when there are more, and it needs the right to export reports.
- CSV exports neutralise formula characters after a semicolon or a line break too, and an import removes the added quotes again.
- CSV import accepts a username that is the email address of the same row, so
  such users can be imported from an export.
- The import form also offers a default for a reference column that has empty
  cells.
- The user form marks its required fields, names the field that is wrong and
  asks for passwords of at least 12 characters.
- With "Generate password", the password shown in the form is now the one that
  is set.
- Users created through the API can request items unless `canrequest` is false.
- A pending invitation for an account that has no password yet can now be
  accepted from its link, which sets the name and password.
- Another user's settings page no longer shows controls that act on your own
  account. It says that settings are personal, and the user page links to it
  only for yourself.
- Directory (LDAP) users can turn on two-factor sign-in: they are asked for
  their password.
- Clearing a user's Language or username now saves the empty value. An email
  address cannot be removed, only replaced, and the message says so.
- Choosing a username that is already taken now says so instead of failing with
  a server error.
- The description of a role can be removed.
- The invitation and password reset forms ask for at least 12 characters, as the
  server does.
- The sign-in page confirms that an invitation was accepted.
- The user list shows a new name or account as soon as an invitation is
  accepted.
- Accepting an invitation allows at most 100 characters for the first and last
  name, like the user forms.
- Temporary access ends at the chosen time. From then on the account cannot sign
  in or use the API, without waiting for the daily job.
- The Access Expires field of the user form shows the time in your own time
  zone, and saving the form does not move it.
- An expiry date cannot be set on your own account or on the last administrator
  without one, so an organization always keeps an administrator who can sign in.
- The daily job ends the access of an expired administrator whenever the
  organization has another one. The only administrator stays, without an expiry
  date, and gets an email saying so.
- Setting a new password for another user signs that user out everywhere.
- SCIM keeps the last administrator active, refuses list filters it does not
  support, and its changes are logged as made by SCIM.
- The directory (LDAP) sync only changes users of its own organization, skips and
  logs a username that is already in use, and keeps the last administrator.
- The installed app keeps no signed-in pages. Without a connection it shows the
  offline page, and changes made offline are still queued.
- The personal data export covers every record that holds the person, without
  passwords, tokens, licence keys or other people's email addresses.
- Removing personal data also deletes invitations and queued emails, and takes
  the name and email address out of tickets, notes and logs.
- Removing personal data first lists what the person still holds or has open,
  and continues only after you confirm it.
- A signed-in browser whose account can no longer be used now reaches the
  sign-in page.
- The personal data export and removal read the directory sync logs of your own
  organization, and the export lists only the lines about the person.
- Removing personal data also takes the sign-in name sent by SCIM or SAML out of
  the audit log.
- The personal data export leaves out the text of queued emails, the answers of
  webhook receivers, and links and keys noted in the audit log.
- The personal data export and removal stay inside your organization.
- When another person has the same name, both look for the email address only in
  free text that is not linked to the account, and the removal says so.
- Removing personal data takes the username out of directory sync logs.
- Two removals of personal data started at the same time now run one after the
  other, and both take full effect.
- A name that goes on after a hyphen is treated as somebody else's name by the
  personal data export and removal, and a longer name that holds the whole name
  counts as the same name.
- When two administrator changes meet, SCIM answers with a conflict and the
  daily job takes that person on its next run and goes on with the others.
- The offline page shows without a connection, also on a first visit.
- Removing personal data handles organizations with large logs much faster.
- Asset and licence pages receive only the names they show or offer, and a
  member's asset pages only the people who hold what is on them.
- The Users page shows the same department tree as the users API.
- The unused endpoint GET /api/user/getUser was removed. Use GET /api/user.
- History timelines on detail and profile pages show IP addresses and browser
  details, also those of sign-in alerts, only with the right to view audit logs.
- Global and advanced search show only the record types your role may view;
  people appear only with the right to view users, from the same department
  tree as the user list.
- The API answers for licence seats, requests, approvals, tickets and purchases
  name the people involved and give their email addresses only with the right to
  view users.
- Cost, report, maintenance, attachment, custom field, checkout history and
  stock alert data need the same right as the page that shows it. The Upcoming
  Maintenance widget needs the right to edit assets.
- The webhook list shows webhooks without an organization only to super admins.
- The Intune sync uses and creates the manufacturers, models and asset
  categories of its own organization.
- Item and person names appear in mails exactly as typed, also when they contain
  characters such as <, & or quotes.
- Mails that automation rules send to an address without an account now belong to
  the organization, so removing personal data covers them.
- The daily retention job also deletes queued mails, directory sync logs and
  webhook deliveries that belong to no organization after 90 days.
- Two people changing the same request, check-out or user at the same moment get
  a message to try again in every case.

## [0.21.9] - 2026-12-24

### Changed

- You can no longer approve your own purchase request unless you are an
  administrator.
- Deciding a purchase request that was already decided answers 409.
- The permissions that nothing checked (edit users, delete users, manage
  organizations, view and edit settings) are no longer offered for roles and API
  keys. Stored roles and keys that list them keep working.
- API keys can be given the procurement scopes.
- Transferring an asset checks it in and checks it out again, with the same
  refusals as a check-out. A transfer to whoever already holds it is refused.
- Items can no longer be handed to deactivated users.
- Every change of an asset's status follows the configured status workflow.
  Check-out, check-in, transfer and approved requests set the status themselves
  and are not restricted by the workflow.
- A category, location, manufacturer, supplier, model or status that components,
  asset templates or open check-outs still use cannot be deleted.
- Lowering a component's total or a licence's seats below what is in use is
  refused.
- A kit is checked out as a whole or not at all: it hands out as many assets per
  category as the kit asks for, and the answer says what is missing.
- Buttons for assets, accessories, licences and consumables follow your rights
  instead of the administrator flag.
- People pickers for new assignments list active people only.
- Reservation days are calendar days in UTC and both ends are included, so a
  reservation can last a single day.
- New reservations and item requests cannot lie in the past.
- Only an administrator can decide their own item request, return, reservation
  or approval.
- The "may request items" setting now applies to new item requests and
  reservations. Users created through the API without it are allowed.
- Approving a licence request takes a free seat and leaves the current holder.
- The person a licence names counts as one of its seats, so a licence is never
  given to more people than it has seats.
- "Overdue" is no longer a request status. An overdue request stays approved and
  the reminder is sent once.
- Deciding an approval that was already decided answers 409.
- A licence page shows who holds the licence to people who may assign it.

### Fixed

- Values of the wrong type in a request are refused with 400: number fields
  take a number or a numeric string, and API key expiry dates, decision notes,
  permission flags, invitation roles, reset tokens and SCIM e-mail lists are
  checked the same way. Bodies that are not JSON, unreadable dates, NUL
  characters and over-long SCIM external ids answer 400 instead of failing.
- Updating the status from the asset page keeps the asset's notes; the comment
  goes into the history.
- Kits can be checked out from their page, which now shows the names of the
  items, as does the history.
- A purchase request can be saved without description, notes or supplier, and
  errors on the procurement pages show as text.
- Each purchase order lists and receives only its own lines. Orders and requests
  whose goods have all arrived now show as received.
- An existing order that cannot be matched to request lines, for example one of
  two orders without a supplier, says so instead of showing an empty table.
- Demo data links each purchase order to its lines.
- Assets created from a goods receipt get the Available status.
- A purchase request shows who approved it and its purchase orders.
- The procurement pages only show the actions you may take.
- People who place orders or receive goods see all purchase requests, and the
  list and a single request follow the same rule.
- A purchase request can only be edited or deleted while it is a draft, also when
  it is submitted at the same moment.
- Users without any role can open the pages the Standard User role opens.
- Roles with the approval right, such as Asset Manager, see the approve, reject
  and confirm buttons and everyone's reservations.
- Buttons on the user, component, kit and audit pages show only to people who
  may use them.
- Print Label is offered with the right to edit assets and loads the label
  templates for those users.
- The maintenance page fills the "Assigned To" list without the right to view
  users.
- A department can no longer be placed under one of its own sub-departments, and
  its parent can be removed again.
- API keys with the Users read scope can list users.
- Deleting a component category no longer deletes its components.
- Component stock stays correct after deleting an asset or editing the total,
  and components can be returned from their page.
- Assigning an accessory twice at the same moment creates one assignment.
- An accessory price can be cleared, the asset API stores warranty details, and
  invalid dates or empty quantities are refused with a message.
- My Item Requests lists only your own requests and reservations, also for
  approvers. A reservation can be cancelled there and offers no Return, and
  statuses read "Overdue" and "Return Pending".
- Booked days show the same in every time zone, and calendar entries name the
  asset. Approving a reservation no longer says that the asset was assigned.
- Request Reservation appears only for people who may create reservations.
- Return requests and cancelled returns are announced as such, and a cancelled
  reservation is announced to whoever did not cancel it.
- The daily jobs for overdue items, expiring access and report emails send their
  mails right away.
- Clearing notifications no longer drops mails that are still waiting to be sent
  or repeats reminders.
- Accessory and licence pages offer Return to the person who holds the item.
- Replacing the holder of a licence or an asset assignment ends the former
  holder's request.
- Licence expiry reminders reach the people who hold a seat.
- Overdue items can be returned and requested again.
- Consumables, and items an administrator took back, can be requested again.
  Deleting an accessory, consumable or licence removes its requests.
- Items assigned to you directly can be returned.
- Items are handed out and reservations approved only for active people.
  Erasing a person cancels their pending requests and upcoming reservations.
- Retired, lost and broken assets cannot be reserved.
- The My Requests widget on the dashboard shows a loan past its end date as
  overdue.
- The asset and consumable pages show the new status, holder, stock and
  check-out history right after a change, without reloading the page.
- The asset history shows status, model, location, supplier, manufacturer and
  category by name, also for older entries.
- A supplier named on a purchase order or purchase request line, and a location
  with sub-locations, can no longer be deleted.
- Accessory, consumable and component pages offer photo upload and removal only
  to people who may edit the item.
- The catalogue lists, such as locations, suppliers and categories, show
  create, edit and delete only to people who may use them.
- The printable report shows names exactly as entered, and its print button
  works.

### Removed

- `POST /api/requests/self-return`. Returns are requested with
  `POST /api/requests` and confirmed by an approver.

## [0.21.8] - 2026-12-24

### Security

- Every API route validates the values of a request before they reach the
  database. Updating is recommended, above all for installations with more than
  one organization.

### Changed

- The help answer about depreciation says which categories can be set up today.

### Fixed

- The project page on GitHub Pages builds again.
- A request with a value of the wrong type, such as an ID that is not a UUID or
  a date that cannot be read, is answered with 400 and changes nothing. This
  includes an empty (`null`) body, notification preferences, SCIM patches and
  the text of workflow actions.
- SCIM reads "True" and "False" sent as text for a user's active flag.

### Removed

- The old `install.sh` and the SQL scripts from before the Prisma migrations.
  `docs/DEPLOYMENT.md` describes the current setup.

## [0.21.7] - 2026-12-24

### Changed

- The Help page has new short guides and corrected answers, and shows only the
  links you can open. The onboarding and dashboard tips match the app.
- The API description at `public/openapi.json` covers API keys, permissions and
  many more endpoints. The API docs page shows which sign-in each endpoint
  accepts.
- Developer documentation: `CONTRIBUTING.md` replaces the outdated developer
  guide, the security guide now covers tenant isolation only, and the pull
  request template lists the current checks.

### Removed

- Outdated development notes and the v0.7.0 test script.

## [0.21.6] - 2026-12-24

### Security

- A request that carries an API key is handled entirely as that key. Before,
  a session cookie sent along with it could decide which organization the
  request worked on.
- User records loaded from the database no longer include the password hash
  unless the code asks for it, and the component details return only the name
  of the person who checked a component out.
- Changing custom field values needs the right to edit that kind of record.
  Completing maintenance needs the right to edit assets, or being the person it
  is assigned to. Both were open to every signed-in member.

## [0.21.5] - 2026-12-24

### Fixed

- The Docker image builds again (the type check could not find the shared test
  helpers).
- A new database can be migrated into the `assettool` schema: end
  `DATABASE_URL` with `?schema=assettool`.
- Docker Compose passes `.env` to the app, so authentication, encryption and
  cron secrets now reach it. `DB_SCHEMA` is the same for build, migrations and
  runtime.
- Docker Compose no longer creates obsolete tables from `sql/init` on a new
  database, and keeps uploaded files in a volume.

### Security

- The server refuses the example values of `BETTER_AUTH_SECRET` and
  `CRON_SECRET`. An installation that still uses one will not start until you
  set a new secret; after a new `BETTER_AUTH_SECRET` everyone has to sign in
  again and set up MFA again.

### Removed

- The unused Redis variables.

### Documentation

- The deployment guide is rewritten and includes the former hosting guide. The
  README, the database migration guide and the GitHub Pages page are corrected.

## [0.21.4] - 2026-12-15

### Changed

- Low-stock alerts are on by default; administrators who never changed their
  notification settings now receive them. Anyone who switched them off keeps
  that choice.
- Administrators are told about maintenance that is due, access that is about
  to expire, and expiring licences that are not assigned to anyone.
- Assets checked out past their expected return date are reported to the
  holder and the administrators, once a week until they are returned.
- The automation rule form no longer offers conditions. They were saved in a
  form the rules never read, and rules created in the form failed when they
  ran; rules now fire on every event of their trigger.

### Fixed

- Automation rules with an invalid stored shape are skipped with a warning
  instead of stopping the scheduled run, and the rules API refuses that shape.

### Database

- Migration `20261216_low_stock_default` makes low-stock alerts the default
  and switches them on for preferences that were never edited.

## [0.21.3] - 2026-12-15

### Added

- New tickets notify the administrators. Ticket comments reach the creator
  and the assignee (never the commenter), or the administrators when nobody
  is assigned.
- Submitted purchase requests notify everyone who may approve them, and the
  requester hears about the approval or rejection.
- Approval requests notify everyone who may decide them, and the requester
  hears the decision.
- Users are told when an asset is assigned to them or taken back, including
  the previous holder on a reassignment.

### Fixed

- Users who never saved their notification preferences get the notifications
  that are on by default; before, they got none of them.
- Asset requests notify everyone who may approve them, and approving a request
  sends the requester one notification instead of two.

## [0.21.2] - 2026-12-15

### Fixed

- The notification bell keeps unread notifications until they are read.
  Before, reading a notification stopped its email from being sent, and a
  delivered email removed the notification from the bell.
- Notification emails are sent right after the event instead of with the
  nightly run; the nightly run retries anything that failed, and a mail
  interrupted mid-send is retried instead of lost. The queue never sends the
  same mail twice.
- Reservation requests notify everyone in the organization who may approve
  them (administrators and users whose role allows approving), and no longer
  deactivated administrators.

### Database

- Migration `20261215_notification_read_state` adds `readAt` and `claimedAt`
  to `notification_queue`; existing notifications that already left the queue
  count as read.

## [0.21.1] - 2026-12-10

### Fixed

- Loading skeletons match their pages more closely: the dashboard goes
  straight to the charts, the settings page shows the user figures and table
  of its first tab, the asset detail and create pages show their real number
  of buttons, the approvals, procurement and import tables use their real
  column count, and pages with a title show one while loading.

## [0.21.0] - 2026-12-10

### Added

- Every page that loads data shows a skeleton in the shape of the page while
  it loads: lists with their toolbar, filters and table, detail pages, forms,
  the dashboard and the settings. Panels inside pages (settings tabs, audit
  log, approvals, tickets, reports, procurement, workflows, reservations)
  show skeletons instead of "Loading..." text. Spinners remain only on
  buttons whose action is running. A test makes sure every new data page
  gets a skeleton.

## [0.20.15] - 2026-12-09

### Added

- The asset list filters by category, location, manufacturer, model and
  assignment (assigned or unassigned), next to status. Filters live in the
  address bar, so a filtered list can be bookmarked or shared, and "Clear
  filters" resets them. The model list follows the chosen manufacturer, and
  the entry count shows how many assets match.

### Changed

- The "Filters" button is now called "Saved views"; a saved view also keeps
  the new filters.

### Fixed

- The status filter offers the organization's own statuses. Before, it showed
  a fixed list, and unticking any status hid assets in statuses such as
  "Lost/Stolen", "Out for Repair" or "Retired".
- The asset list's "Manufacturer" column header was misspelled.

## [0.20.14] - 2026-12-09

### Changed

- No coloured stripes on the side of alerts, sections, table rows or the
  selected navigation item any more. Alerts colour only their icon; selected
  rows and navigation items keep their neutral background. The design guard
  rejects such stripes.

## [0.20.13] - 2026-12-09

### Added

- `bun run lint:design` checks the source for patterns the design language
  rules out (palette colours, bold weights, large radii and shadows, hover
  and press transforms, ring-based focus). It runs in CI with the lint job.

### Changed

- Chart tooltips, the search suggestions list and the install prompt use
  the popover surface and shadow, and the asset form buttons no longer cast
  a heavy shadow.
- `docs/DESIGN.md` describes the finished state: tokens, primitives and
  the design guard.

### Removed

- The old success, warning and info colour tokens and the old small-shadow
  token, which nothing uses any more.

## [0.20.12] - 2026-12-09

### Changed

- The current page in the sidebar and the mobile menu is marked with a thin
  blue bar and announced to screen readers as the current page.
- Sidebar links are a fixed 32px tall.

### Fixed

- Every custom button and link in the app shell, ticket cards, calendar,
  settings and forms shows the keyboard focus outline, including the skip
  link and the logo links.
- Icon-only buttons (edit, delete, more actions, pagination, remove role and
  others, 41 in all) have accessible names for screen readers.
- The global search field no longer shows a field ring inside the search
  dialog, and it keeps a visible keyboard focus outline.

## [0.20.11] - 2026-12-09

### Changed

- Charts in reports, the dashboard and the TCO page use the app's chart
  colours (blue, green, amber, purple, teal, then red and gray). They switch
  to brighter variants in dark mode, and their grid lines and axis labels
  follow the theme.
- Map markers are neutral dark pins without a glow, and the popups and
  legend follow the theme.
- The password strength meter, ticket board columns, health-score bars,
  notification count and primary-photo marker use the app's status colours.
- Icons that carry a status use the status colours. Status counts in audits
  and duplicate confidence levels show a dot, figures and changed values in
  reports and the audit log are neutral, and error text uses the error
  colour.
- Approve buttons use the standard primary button instead of green and blue
  fills.

### Removed

- An unused health-label colour helper.

## [0.20.10] - 2026-12-09

### Changed

- Sections on detail pages and in create and edit forms are white cards with
  12px corners and a soft ring, like the rest of the app's cards, instead of
  outlined boxes on the page background.
- Boxes inside cards (list rows, table wrappers, setting panels, key and code
  fields) draw their edge as a hairline ring instead of a border, and
  clickable ones highlight on hover instead of lifting with a shadow.

## [0.20.9] - 2026-12-09

### Changed

- Page titles look the same on every page: 24px semibold with tight letter
  spacing. Form pages no longer grow their titles to 30px on wide screens,
  and the sign-in, registration, setup and password screens use the same
  title size.
- Report, compliance, dashboard and TCO figures use one stat style with
  aligned digits; coloured figures in the warranty and depreciation reports
  are neutral, with the meaning carried by their labels.
- The admin audit log, workflows, tickets, GDPR, compliance and team pages
  and the user tickets page no longer add their own padding on top of the
  app's page padding, so they line up with the other pages.

## [0.20.8] - 2026-12-09

### Changed

- Deleting categories, models, components, departments, organizations,
  custom fields, label templates, audit campaigns and attachments, removing
  the storage configuration, completing an audit campaign, returning a
  component and discarding unsaved edits ask in the app's confirmation
  dialog instead of the browser's pop-up. The dialog names the action, starts
  with focus on Cancel and works the same in every browser and theme.

## [0.20.7] - 2026-12-09

### Changed

- Notices and errors use one alert style: a neutral surface with the status
  colour as a thin left edge and on the icon. This covers form errors on sign
  in, registration, setup, password and MFA screens, the billing trial notice,
  storage status and connection test results, camera-access errors in the
  scanners, the GDPR warning, help tips, the storage hint on attachments and
  the demo notice on sign in.
- The demo and offline banners and the suspended-organization page use
  neutral surfaces instead of coloured fills.
- Health labels, Freshdesk ticket states and API method labels show as
  neutral pills with a status dot.

### Fixed

- Form errors are announced by screen readers (`role="alert"`).
- Taken asset tags and serial numbers mark the field with `aria-invalid`.
- Warning, info, success and error alerts show their coloured edge; it was
  hidden behind the default edge since 0.20.3.

## [0.20.6] - 2026-12-09

### Changed

- Statuses, priorities, audit actions, ticket and procurement states, stock
  levels and search result types show as neutral pills with a small coloured
  dot instead of coloured fills, in light and dark mode alike. About 200
  per-page colour definitions are replaced by seven shared dot styles.
- The booking calendar legend uses dots, and rejected bookings are struck
  through in muted text.
- Approve, reject and cancel buttons on asset reservations are neutral icon
  buttons.
- Changed values in the history timeline show the old value struck through
  in muted text and the new value in full contrast, without red and green.

## [0.20.5] - 2026-12-08

### Changed

- Bold text uses the semibold weight everywhere (the design language uses
  three weights: regular, medium and semibold).

### Fixed

- Secondary labels and captions on detail pages, forms and lists are muted
  again. About 200 class names came from an earlier UI library and no longer
  existed, so that text showed in full contrast and some boxes lost their
  intended background.
- Error text that used a missing colour class shows in red again.

## [0.20.4] - 2026-12-08

### Changed

- Confirmation dialogs behave as alert dialogs: focus starts on Cancel, and a
  click outside cannot dismiss them by accident. Escape still cancels, except
  while the action runs.
- Toasts use a neutral surface with the status colour only on the icon,
  instead of coloured fills, and follow the theme chosen in the app.

### Removed

- An unused duplicate of the responsive table component.

## [0.20.3] - 2026-12-08

### Changed

- Badges are neutral pills. The success, warning, info and destructive
  badges show their state as a small coloured dot instead of a coloured fill.
- Tables use sentence-case column headers, hairline row dividers and a blue
  edge on selected rows.
- Tabs are underline tabs with a blue marker on the active tab.
- Alerts keep a neutral surface; warning, info, success and error alerts show
  their colour as a thin left edge and on the icon.
- Progress bars are thinner, and loading skeletons stop pulsing when reduced
  motion is requested.

## [0.20.2] - 2026-12-08

### Changed

- Cards, dialogs, sheets, popovers, dropdown menus, select lists, the command
  palette and tooltips follow the design language: 12px corners, shadow rings
  and soft elevation instead of borders, a light backdrop behind dialogs and
  sheets, and dark tooltips. Card titles are 16px and dialog titles 18px.
- Close buttons in dialogs and sheets show the keyboard focus outline.

### Fixed

- Overlays and page transitions animate again. The animation plugin was
  installed but never loaded, so menus, dialogs and tooltips appeared without
  their fade. Reduced-motion settings drop the scale and slide.

## [0.20.1] - 2026-12-08

### Changed

- Buttons, text fields, selects, checkboxes, radio buttons and switches follow
  the design language: shadow-ring edges instead of borders, 6px corners,
  near-black checked states, colour-only hover, and no shrink on press.
  Button sizes are 32, 40 and 48px. Link buttons are blue.
- Keyboard focus looks the same on every control: a 2px blue outline (the
  `focus-ring` and `focus-ring-inset` utilities).
- Placeholder text keeps 4.5:1 contrast.

### Fixed

- Fields with an error in the user forms and the password change are marked
  with `aria-invalid`, so screen readers announce the error and the red edge
  shows again.

## [0.20.0] - 2026-12-08

### Added

- A design language for the app in `docs/DESIGN.md`: grayscale surfaces, one
  blue accent for links, focus and the current selection, signal colours as
  small dots, Geist at three weights, shadow-ring borders, 6px and 12px
  corners. The following releases move the interface to it step by step.
- Design tokens for it in the global stylesheet: surfaces, text, signal and
  chart colours, shadow rings, radii, an easing curve and the `text-title`,
  `text-heading` and `text-stat` type roles. All text colour pairs pass WCAG AA
  in light and dark mode.

### Changed

- Icons draw with a 1.5px stroke.
- Corners are slightly tighter (6px controls, 8px large boxes, 12px cards).
- The asset status chart and the TCO chart tooltip use the new chart and
  surface tokens.
- shadcn/ui configuration matches the project (TypeScript, Lucide icons,
  Tailwind 4 stylesheet path).

### Fixed

- The app uses the Geist font. The font variable had the Tailwind 3 name, so
  pages fell back to the system font.
- Dark-mode styles follow the theme chosen in the app instead of the operating
  system setting.

## [0.19.3] - 2026-12-08

### Added

- Pages and the navigation follow the organization's features in cloud mode,
  for administrators too. Feature pages (new procurement requests, the TCO
  dashboard, the advanced and TCO report tabs) explain that the feature is not
  available; pages that list stored records (procurement requests and orders,
  workflows) stay reachable so records can be read, deactivated and deleted.
- In cloud mode the billing settings show a "Manage billing" card that hands
  over to the billing site.
- The deployment guide describes cloud mode: configuration, the internal API
  contract, the status vocabulary, events, the billing handoff and the order
  for rotating the shared secret.

### Changed

- The admin workflows and settings pages check administrator rights against
  the database instead of the session.

### Removed

- The legacy plan gate and the upgrade prompts in the app.

## [0.19.2] - 2026-12-08

### Added

- Super-admins create an organization together with its first administrator
  (Admin > Settings > Organizations). The administrator gets a link to set a
  password; the response says whether the mail went out. Registration uses the
  same path, and every new organization's administrator counts as a seat.
- An internal API for the control plane (`/api/internal/*`, cloud mode only):
  list organizations, push entitlements, suspend, lock and reactivate,
  authenticated with the control-plane secret (and the previous secret during
  rotation).
- Signed `org.created` events to the control plane once the first
  administrator exists, with the administrator as billing contact.
- A billing handoff from the billing settings to `BILLING_URL` with a signed,
  single-use token; the content security policy allows that form target.
- Test vectors for the control plane (`tests/fixtures/control-plane-vectors.json`).

### Changed

- `POST /api/organizations` requires the first administrator (name and
  e-mail).
- In cloud mode, self-registration stays closed unless it is switched on; the
  settings form shows the state the server enforces.

## [0.19.1] - 2026-12-08

### Added

- In cloud mode, features and limits come from each organization's
  entitlements: API keys, procurement, SCIM, advanced reports, the TCO
  dashboard and its schedules, custom fields and workflow automation. A
  missing feature blocks creating and changing; listing, reading stored values,
  deactivating and deleting stay open.
- API keys are checked against the organization's features on every use.
- Asset and user limits are counted and written in one transaction under an
  organization lock for every creator (forms, import, invitations, procurement
  receipts, SCIM, SSO, LDAP, Intune) and for reactivations, so concurrent
  requests cannot exceed a limit.

### Changed

- Organization-less users cannot create organization records in cloud mode.
- Without the SCIM feature, the organization's SCIM tokens are refused for
  every request, including deprovisioning; administrators deactivate users in
  the app.
- The legacy global SCIM token is refused in cloud mode.

## [0.19.0] - 2026-12-08

### Upgrade notes

- `SELF_HOSTED` is no longer read. The hosted service is switched on by
  `CONTROL_PLANE_SECRET` (cloud mode). Deployments without it follow the
  self-hosted policy for organization status, features and limits; stored
  plan values are ignored there.
- Per-organization storage endpoints must now be public https URLs. To keep
  an internal endpoint such as `http://minio:9000`, set
  `ALLOW_PRIVATE_STORAGE_ENDPOINTS=true` (ignored in cloud mode).
- The marketing pages (landing, pricing, legal pages, sitemap) are no longer
  part of the app. `/` opens the dashboard or the sign-in page, and
  `robots.txt` disallows all crawling. Set `NEXT_PUBLIC_MARKETING_URL` to show
  privacy and terms links on the sign-in and register pages.

### Added

- Cloud mode configuration: `CONTROL_PLANE_SECRET`, an optional previous secret
  for rotation, `NEW_ORG_ENTITLEMENTS`, `CONTROL_PLANE_WEBHOOK_URL` and
  `BILLING_URL`, validated at startup and as a preflight in the production
  build.
- A deployment marker: a database marked as hosted refuses to start without
  the control-plane secret, armed by a confirmed cut-over script.
- Typed denials for missing features and reached limits, answered with a
  consistent error body.

### Changed

- Reaching the user limit no longer suggests upgrading a plan.
- The billing settings tab only shows in cloud mode.
- The billing API routes answer 404 outside cloud mode; Stripe checkout and
  portal also need the legacy Stripe billing to be configured.
- `STRIPE_SECRET_KEY` without `STRIPE_WEBHOOK_SECRET` is reported as a
  configuration error at startup.
- The offline page no longer falls back to `/`, which is now a redirect.

## [0.18.3] - 2026-12-08

### Fixed

- Table search fields (assets, users, accessories, licences, consumables) no
  longer lose typed text. The search is written to the address bar without a
  page reload, so filtering no longer reloads the page's data either.
- The asset search finds an Apple serial number scanned from the box barcode,
  which adds a leading "S".
- The asset table shows "Page 1 of 1" with "Next" disabled when nothing
  matches, instead of "Page 1 of 0".

## [0.18.2] - 2026-12-04

### Added

- Administrators can deactivate and reactivate users in the user edit form.
  Deactivation ends the user's sessions at once; nobody can deactivate
  themselves or the last active administrator. The user list shows inactive
  users and filters by status. "Remove personal data" on the user edit form
  anonymizes a user through the existing GDPR anonymization.

### Changed

- A plan's user limit counts active users only, so deactivating a user frees a
  seat. Reactivating a user needs a free seat, also through SCIM and LDAP.
- The label for users without request rights is now "Requests off" instead of
  "Deactivated".
- The active sessions list marks the session in use, and signing out other
  sessions always keeps it. The list appears only on your own settings page.
- The self-registration switch takes effect: when it is off, registration is
  refused. When it was never set, registration stays open as before.
- The audit log retention period is stored in the database instead of a local
  file, so it persists on hosts with a temporary file system, and the retention
  job uses it (30 to 3650 days).
- Settings that had no effect are hidden until they are built: maintenance
  mode, the strong-password and demo-mode switches, company name and logo,
  timezone, date format, currency and language defaults, the system-wide
  notification settings, EULA templates, the required role and notification of
  status transitions, e-mails for stock alerts, the language selector, the
  report file format, and the retention periods for deleted users and exports.
  `TECHNICAL_DEBT.md` lists them under "Hidden until built".
- Public pages claim only what the product does: plan limits match the plans
  (Starter 100 assets and 3 users); per-customer SSO and SCIM, support tiers,
  hosting location, annual billing, discounts and data retention after
  cancellation are no longer promised.

### Upgrade notes

- Self-hosted installations: an audit log retention period saved earlier in
  `data/gdpr-settings.json` is carried over automatically on the first run. If
  that value is outside 30 to 3650 days (or the file cannot be read), the
  purge pauses until an administrator sets a value on the GDPR page.

## [0.18.1] - 2026-12-04

### Changed

- Asset tags and serial numbers are unique within an organization instead of
  across all organizations.
- Search matches the beginning of words: "LAP-00" finds "LAP-0042" and "mac"
  finds "MacBook". When the full-text search finds nothing, a plain text match
  runs as before. Search text is limited to 200 characters and 10 words.
- Lists without a chosen sort order show the newest entries first, or sort by
  name for lookup lists such as categories, locations and manufacturers.

### Fixed

- Exports write amounts and numbers as plain values without surrounding quotes;
  values are quoted only when CSV requires it, and dates stay plain dates. In
  spreadsheet exports, amounts are number cells.
- Paging through lists and exports no longer repeats or skips rows when several
  rows share the sorted value, and the asset table sorts all rows before it shows
  a page.
- Invalid ids, dates and similar input are answered with an error message
  (400) instead of a server error, and the audit log search works again.

## [0.18.0] - 2026-12-04

### Changed

- Checking an asset out to a person now also assigns it to that person and sets
  its status to "Active"; checking it in removes the assignment and sets it to
  "Available". Assets that are retired, disposed, lost or stolen, out for repair
  or archived cannot be checked out, nor can an asset another person holds or has
  reserved for the day, and deactivated users cannot receive assets. Open
  check-outs made before this version receive their missing assignment during
  the upgrade. A bulk check-out takes at most 100 assets.
- A retired, lost or similar asset keeps its status when it is checked in.
- Approving a reservation only blocks its period: the asset is handed over with a
  normal check-out when the day comes. Overlapping reservations are refused, and
  a period may start when the previous one ends.
- Several people may request the same item and wait in turn; each person has at
  most one open request per item and an asset has one holder at a time. Requests
  for items that are not requestable or not available are refused.
- Returning a requested item works again: the request moves to "return pending"
  instead of failing, and a self-return closes the request. Checking an asset in
  closes its open request.
- Users with the `reservation:approve` permission (for example Asset Managers) may
  approve and reject requests and reservations, not only administrators.
  Approving a request also needs the right to hand out that kind of item
  (`asset:assign`, `license:assign`, `accessory:edit` or `consumable:edit`).
  Users without `reservation:approve` see only their own reservations.
- Cancelling a return request keeps the item's request open; after a return the
  asset shows "Pending" while another person's request for it is waiting.

### Fixed

- A purchase request can no longer be turned into two purchase orders, and
  receipts can no longer exceed the ordered quantity, also when two people act at
  the same time.
- The purchase order list and detail pages load again, and recording a receipt
  from the detail page works.
- Concurrent check-outs, approvals and reservations of the same item no longer
  both succeed.

### Removed

- The unused `/api/reservations` endpoints. Reservations are managed through
  `/api/asset/reservations`.

## [0.17.2] - 2026-12-03

### Security

- Licence keys of tracked software are encrypted in the database. The full key
  is shown only to administrators and to users who may edit licences. Everyone
  else sees a mask in lists, exports, notifications and webhook payloads: the
  last four characters of a key with twelve or more characters, nothing of a
  shorter one.
- Existing audit entries and stored webhook deliveries no longer contain licence
  keys. Emails and audit entry names written before this version, in which the
  key served as the licence's display name, are not rewritten.
- Exports require the `report:export` permission in addition to the permission
  to view the exported records.

### Added

- Idle sign-out as an organization setting: an administrator can have browsers
  signed out after a chosen number of minutes without activity (admin settings,
  "Session"). It is off by default and works in the browser.

### Changed

- Existing licence keys are encrypted by `scripts/encrypt-licence-keys.ts`. The
  Vercel build runs it after the migrations; self-hosted installations run it
  once after upgrading (see `docs/HOSTING_GUIDE.md`).
- `ENCRYPTION_KEY` now also protects licence keys. Keep a copy of it: without
  the key, stored licence keys cannot be read and show as unavailable. Do not
  change the key, because there is no tool yet to re-encrypt stored keys.
- A licence cannot be saved with a masked key in place of the real one.

### Removed

- Searching and sorting licences by key.
- The documented 30-minute inactivity timeout and the `FEATURE_SESSION_TIMEOUT`
  flag, which had no effect. The platform-wide "Auto Logout" field is replaced
  by the organization setting.

## [0.17.1] - 2026-12-03

### Security

- Label templates belong to one organization. A migration copies the existing
  templates into every organization, and an organization can only read, change,
  delete and print with its own templates.
- Pages apply the same permission checks as their APIs. This covers the detail,
  create and edit pages of assets, accessories, components, consumables, licences
  and kits, as well as audits, import, procurement, reservations, approvals,
  reports, maintenance, the audit log and the create and edit pages of lookup
  tables.

### Added

- Audit log entries for changes to settings, GDPR retention and exports, API key
  creation and revocation, password resets, user edits, failed sign-ins and
  account locks.
- New organizations start with a default label template.

### Fixed

- The components list no longer fails when its data comes from the cache.

### Changed

- The navigation shows entries by permission, so a role such as Asset Manager
  sees the pages its permissions allow.
- A user can no longer open a page by typing its address without holding the
  matching permission.

## [0.17.0] - 2026-12-03

### Security

- API keys are limited to their scopes and to the permissions their owner
  currently holds. Keys are refused on admin endpoints and on endpoints that are
  not tied to a permission, and a key can only be created with scopes its creator
  holds.
- Accepting an invitation no longer moves an account that belongs to another
  organization. The invited person gets a clear message instead.
- Anonymizing a user now deactivates the account, removes its sessions,
  credentials, roles and two-factor data, and disables its API keys.
- Account lockout applies regardless of how the email address is capitalized.
  Locked and deactivated accounts get a proper error response instead of a
  server error.
- Rate limiting and audit entries use a client address derived from trusted
  proxy hops instead of the first `X-Forwarded-For` value.
- Creating an administrator, through the user form or an import, now requires an
  administrator's own session.
- Page requests ignore API keys, and the invitation list no longer contains
  invitation tokens.

### Changed

- **API keys:** integrations that called admin endpoints or endpoints without a
  permission (for example search, reports and dashboards) with an API key now
  receive 403.
- New setting `TRUSTED_PROXY_HOPS` (default `1`): the number of trusted reverse
  proxies in front of the application. Deployments behind more than one proxy
  must set it. Vercel needs no change.
- Creating, cancelling and accepting a team invitation is recorded in the audit
  log.

## [0.16.5] - 2026-12-03

### Changed

- Vercel deployments run their server functions in Frankfurt (`fra1`), set in
  `vercel.json`, so the application runs in the same region as its database.

## [0.16.4] - 2026-12-03

### Security

- The session response and the session cookie no longer include the user's password hash.
- The user detail, user edit, audit campaign detail and audit scan pages check the same
  permissions as their APIs.
- Values stored under keys such as `secret`, `password` or `token` are redacted before they are written to the audit log. A migration replaces
  webhook signing secrets in existing audit entries. Set a new signing secret on every
  webhook whose secret was changed through the edit form before this release.

### Fixed

- Users with two-factor authentication reach the verification page after entering their
  password.
- The set-password link from the invitation email opens for logged-out users.

### Changed

- The analytics script is opt-in. It loads only when `ANALYTICS_SCRIPT_URL` and
  `ANALYTICS_WEBSITE_ID` are set, and then only on the marketing pages.

### Removed

- The demo reset cron route `/api/cron/demo-reset`, `scripts/reset-demo-db.mjs` and the
  `db:demo-reset` npm script. Demo data is seeded with `npm run db:demo-seed`.

## [0.16.3] - 2026-11-16

### Changed

- Dependencies: every minor and patch update was applied.
  - `next`, `eslint-config-next` and `@next/bundle-analyzer`: 16.4.4 → 16.4.6.
  - `react`, `react-dom` and `react-is`: 19.2.6 → 19.3.1; `@types/react` → 19.3.0.
  - `prisma` and `@prisma/client` → 7.10.1.
  - `better-auth` → 1.6.34, the latest 1.6.
  - Also updated: Radix UI, `lucide-react`, Tailwind 4.3.5, `@node-saml/node-saml` 5.2,
    `jose`, `pg`, `maplibre-gl` 5.24.1, `stripe` 22.6.2, the AWS and Azure storage SDKs,
    Playwright, Vite, Vitest and Prettier.
  - Production advisories: 13 → 9. The remaining critical and high ones are in
    better-auth 1.6 and maplibre-gl 5 and are not reachable (TECHNICAL_DEBT 91–92).
- Major upgrades are listed as TECHNICAL_DEBT 111–116.

## [0.16.2] - 2026-11-16

### Changed

- `prisma/demo-seed.js` is rewritten as an additive, re-runnable multi-tenant seed. It
  creates three demo tenants with their own users, roles, locations, catalog, assets,
  accessories, consumables, components, licences with seats, maintenance, reservations,
  requests, audits, procurement (Professional and Enterprise only), custom fields and six
  months of audit logs:
  - Northwind Logistics: Professional, 250 assets;
  - Brightside Dental: Starter, 60 assets;
  - Helios Engineering: Enterprise, 400 assets.
- It only touches organizations whose slug starts with `demo-`, and re-runs replace their
  data. Before, it wiped every table, left its data without an organization, and created
  users that couldn't sign in.
- Run it with `DEMO_SEED_CONFIRM=yes DATABASE_URL=… node prisma/demo-seed.js`; `.env` is
  not read. Logins: `admin@northwind.demo` (also `brightside`, `helios`) with
  `DemoPass-2026!`.

## [0.16.1] - 2026-11-03

Follow-up to the 0.16.0 audit: most of the items it left open (TECHNICAL_DEBT 91–110).

### Security

- API keys: new keys store a 16-character lookup prefix, so a request costs one bcrypt
  compare instead of one per active key on the platform (debt 95). Existing keys keep
  working through a bounded legacy fallback; rotate them to drop it.
- Password-reset and set-password tokens and SCIM bearer tokens are stored as SHA-256
  digests (debt 96). Legacy plaintext SCIM rows are rehashed on first use.
- Purchase-order numbers and licence keys are unique per organization instead of
  globally (debt 97): no more PO-number collisions across tenants, and the licence key is
  no longer a cross-tenant existence oracle. A duplicate key answers 409, not 500.
- The last-admin check and the demotion run in one Serializable transaction (debt 104).
- The full-text `truncated` flag is only reported to callers without a department scope.

### Fixed

- "Return item" from My Requests sends the entity id and works again (debt 108).
- Scheduled report emails link to the reports page instead of a `data:` URI that mail
  clients block (debt 100).
- Low-stock alerts are de-duplicated; the 7-day access-expiry warning is sent once
  (debt 101).
- Asset assign/unassign invalidate the `assets_all` cache (debt 102).
- Search responses carry `truncated: true` when the 1000-result cap was hit (debt 107).
- Kit items are picked from a list instead of pasting UUIDs (debt 99).
- Webhook docs say the URL must be final, because redirects aren't followed (debt 110).
- `Dockerfile.dev` installs with bun from `bun.lock`; the stale `package-lock.json` is gone;
  `protocol-buffers-schema` override (debt 93, partly).

### Upgrade notes

- Two migrations: `20261103_api_key_lookup_prefix` widens `api_keys."keyPrefix"` to 16;
  `20261103b_org_scoped_business_keys` swaps the global unique indexes on
  `purchase_orders."poNumber"` and `licence."licencekey"` for per-organization ones. Both
  are non-destructive.
- Reset and set-password links sent before the deploy stop working; users request new ones.
- New `scim_tokens` rows must be inserted as `sha256:` + the SHA-256 hex of the token
  (a plaintext insert still works and is upgraded on first use).
- Org-less licences (self-hosted without organizations) no longer get a duplicate-key check.

## [0.16.0] - 2026-11-03

A full audit (six parallel reviews: auth, tenant isolation, billing and jobs, untrusted
input, UI, business logic) plus a dependency refresh. 0.15.1–0.15.3 were not released on
their own; they ship with this release.

### Security

- Dependencies: `next` 16.2.6 → 16.4.4 (unauthenticated RCE in image optimization,
  `use cache` and `next/og`; proxy bypass; SSRF), `@sentry/nextjs` → 10.78 (tunnel-route
  middleware bypass), `sharp` → 0.35.5 (libvips, libheif, librsvg), `zod` → 4.6.7, and
  bounded overrides for the transitive `@xmldom/xmldom`, `brace-expansion`,
  `browserslist`, `fast-uri` and `source-map-js`. No high advisory is left that reaches
  the app (see the debt register for better-auth and maplibre-gl).
- The asset map popup is built from DOM nodes; a location name was rendered through
  maplibre's `setHTML`, whose sanitizer has a published bypass (stored XSS).
- SSRF: webhook delivery no longer follows redirects; IPv6 addresses (including
  IPv4-mapped, NAT64 and 6to4 forms) are classified with `node:net`; the per-org S3
  endpoint is validated on save, on test and when the client is built; the integration
  test route reuses the same validation.
- Microsoft account linking is trusted only when `MICROSOFT_TENANT_ID` is a tenant GUID
  (with `common`, any Entra tenant could assert an existing user's email).
- `PUT /api/user` no longer changes the caller's own password or email (use Settings →
  Change password); password reset and set-password revoke the user's sessions; the
  session cookie cache is 60 seconds; usernames can't contain `@` and login prefers an
  exact email match; admins can't demote themselves or the last admin; admin session
  revocation is scoped to the organization; OIDC userinfo can't override the verified
  ID-token `sub`, `email` or `email_verified`.
- Permissions: data export requires the entity's view permission; report schedules need
  `report:view` and their updates are validated; attachment upload, update and delete
  need the entity's edit permission; maintenance schedule writes need `asset:edit`;
  non-admins get only public user columns from `GET /api/user`.
- Tenant isolation: the compliance export counted every tenant's audit log; the
  asset-tag suggestion read foreign names by id; full-text search id lookups are scoped
  and capped; org-less callers no longer list every organization; overdue-return mails
  for an org-less user no longer go to every admin on the platform; invite accept and SSO
  sign-up refuse locked organizations.
- Limits: CSV import is capped at 5 MB and 5000 rows; label PDFs at 200 assets; thumbnail
  generation at 40 megapixels.

### Fixed

- Billing: a checkout grants the plan only when paid (async payment methods are handled);
  a second checkout for a subscribed org answers 409; `past_due`, `unpaid` and
  `incomplete_expired` subscriptions start the suspension grace period; expired-trial
  downgrades re-check their filter.
- Notifications: expiry emails are de-duplicated per window and go to active admins
  only; the email queue drains within a time budget each run instead of 10 per day;
  overdue-return failures are isolated per item; scheduled reports stop for users who
  left the schedule's organization.
- Inventory: editing a component no longer resets its quantities (zod `.partial()` kept
  the create defaults); concurrent checkouts can't oversell components or consumables;
  double check-ins and double checkouts answer 409; released licence seats are reused and
  seat numbers no longer collide; item requests and reservations follow a transition
  table with owner checks; maintenance due dates advance from completion, once.
- Malformed JSON bodies answer 400 instead of 500; duplicate asset tags or serial
  numbers answer 409; cached lists refresh after assignments, requests, audits and kits.
- UI: the depreciation settings, the four item-category deletes and the invitation role
  list had no working API behind them; non-admin dashboards no longer switch to the admin
  widgets; widgets and the billing tab no longer crash on an API error; admin breadcrumbs
  pointed at a 404.

**Upgrade notes**

- No migration.
- Microsoft SSO on a `common`/`organizations` tenant no longer links a sign-in to an
  existing local account by email; set `MICROSOFT_TENANT_ID` to your tenant GUID.
- API clients that changed their own password or email through `PUT /api/user`, or sent
  usernames containing `@`, now get a 400.

## [0.15.3] - 2026-11-02

Closes the last open cross-tenant items from the 0.15.1 reviews (debt items 83, 84, 89
and 90). 0.15.1 and 0.15.2 were not released on their own; they ship with this release.

### Removed

- Moving an asset into another organization (`POST /api/asset/transfers` with
  `transferType: "organization"`, super-admin only since 0.15.1). A moved asset kept the
  old organization's location, model, supplier, manufacturer, status and category
  (which also blocked that organization from deleting them), its user assignment, open
  checkouts, reservations, custom field values, and attachments in the old
  organization's storage. The request now answers 400; past organization transfers stay
  visible in the asset's transfer history.

### Security

- Kits (`POST`/`PUT /api/kits`, `PUT /api/kits/[id]`), audit campaigns (`POST /api/audits`,
  `PUT /api/audits/[id]`) and approval requests (`POST /api/approvals`) refuse items,
  scopes and entities of another organization before storing them (item 89).
- "Global" saved filters are shared within the author's organization only; they were
  returned to every tenant (item 90).
- SCIM user provisioning checks the user limit of the token's organization; without a
  session it found no organization and always allowed (item 90).
- The component category and audit campaign updates and the asset transfer writes carry
  the organization filter on the write itself, and a user transfer reads the current
  assignment inside its transaction (item 84).

### Fixed

- Editing an audit campaign without sending `scopeType` (a rename, a new due date) reset
  its scope to "all". The update schema no longer applies the create default.

## [0.15.2] - 2026-10-30

Closes the cross-tenant leftovers found by the 0.15.1 reviews (debt items 82 and 85–88).
0.15.1 was not released on its own; it ships together with this release.

### Security

- `/api/reservations` is scoped to the caller's organization (item 85). `POST` reserved
  any tenant's asset by id and echoed its name and tag; it now answers 404 for a foreign
  asset. `GET` listed every tenant's reservations, including the requesters' names and
  emails, to any admin or `reservation:approve` holder; it now lists only reservations
  of the caller's organization's assets.
- Reverting an audit-log entry (`POST /api/admin/audit-logs/[id]/revert`) reads and
  writes the target only within the caller's organization, and refuses a snapshot whose
  references (location, supplier, category, …) belong to another organization (item 86).
- Setting a default status (`POST`/`PUT /api/statusType`) clears the previous default
  only within the caller's organization; it cleared every tenant's default (item 87).
- CSV-imported locations belong to the importing organization; they were created
  without one and never showed on the tenant's pages (item 88).
- Write routes check every referenced id in the request body against the caller's
  organization before storing it (debt item 82, found by the 0.15.1 reviews). Until now
  a tenant holding another tenant's id could attach records to that tenant's rows, read
  them back through the response, and, for component categories (`onDelete: Cascade`),
  lose its components when the other tenant deleted the category. A foreign id now
  answers 400 `"<Thing> not found in your organization"`. Covered:
  - accessories, assets (`/api/asset`, `/api/asset/addAsset`), asset templates,
    components (`/api/components`, `/api/components/[id]`), consumables and licences:
    manufacturer, supplier, location, model, status, category and licensed user;
  - locations: parent location (a location can no longer be its own parent);
  - consumable checkouts and licence seats: the target user (the seat response and its
    webhook carried the foreign user's email);
  - audit campaigns: auditors; audit scans: asset and location;
  - `PUT /api/user`: department; purchase requests: department and item suppliers
    (`generate-po` copied those suppliers onto the order);
  - CSV import of accessories, consumables and licences: reference columns (the
    defaults were already scoped).
- New helper `findForeignReference()` in `src/lib/org-references.ts`: one `findMany`
  per referenced model, scoped like `scopeToOrganization` (an org-less caller matches
  only org-less rows).

### Fixed

- Reverting a component or kit change failed with 500, and `verifyEntityOrgOwnership`
  never recognised a component (custom field values on components were refused): both
  looked up the Prisma client as `Component`/`Kit` instead of `component`/`kit`.

**Upgrade notes**

- No migration. A record that still points at a legacy reference row without an
  organization (for example a component category created through the API before
  0.15.1) answers 400 when an edit re-sends that id. The read-only count query in the
  0.15.1 upgrade notes finds those categories.

## [0.15.1] - 2026-10-29

Closes the cross-tenant gaps that were still open from an external security report
received 2026-10-29. The report's other items (approvals, licence seats, user-asset
assignment, the source-asset lookup in transfers, the super-admin fallback, the OIDC
signature check) were already fixed in 0.9.4–0.14.0.

### Security

- `/api/componentCategory` is scoped to the caller's organization. `GET` listed every
  tenant's categories, `PUT` renamed any category by id (a foreign id now answers 404),
  and `POST` created categories without an organization, so they never showed on the
  tenant's own pages.
- `POST /api/asset/transfers` with `transferType: "organization"` is super-admin only
  and requires an existing target organization that differs from the asset's current
  one. Any tenant admin could push their own assets into a foreign or nonexistent
  organization. The body is now validated with `createTransferSchema` (UUIDs, transfer
  type); a malformed body answers 400 `Validation failed`.

### Changed

- The asset detail page offers the "Organization" transfer type to super-admins only.

**Upgrade notes**

- No migration. Component categories created through the API before this release have
  `organizationId = NULL` and no longer appear in the API either (the pages never
  showed them). Count them read-only before deciding on a backfill:
  ```sql
  SELECT cc.id, cc.name, count(c.id) AS components,
         array_agg(DISTINCT c."organizationId") AS component_orgs
  FROM component_categories cc
  LEFT JOIN components c ON c."categoryId" = cc.id
  WHERE cc."organizationId" IS NULL
  GROUP BY cc.id, cc.name;
  ```

## [0.15.0] - 2026-10-12

Phase 1a of the SaaS boundary (`docs/superpowers/specs/2026-10-05-saas-boundary-design.md`):
the database gains the columns the control plane will drive, and the legacy billing code
starts recording entitlements. Nothing reads them yet, so enforcement is unchanged, apart
from the API change under Security.

### Added

- `organizations.entitlements` (JSONB) and `organizations.lockedAt` (timestamp), both
  nullable, migration `20261012_org_entitlements_locked_at`.
- The Stripe webhook, the trial cron and the register trial record `entitlements`
  alongside `plan`, `maxAssets` and `maxUsers` while Stripe is configured.
- `scripts/backfill-entitlements.ts` maps every organization's legacy plan to
  entitlements (dry run by default).

### Security

- The organization routes (`GET /api/organizations`, `POST /api/organizations`,
  `GET /api/organizations/[id]` and `PUT /api/organizations/[id]`) return an allow-list
  of fields. They no longer send `plan`, the Stripe customer and subscription ids,
  `trialEndsAt`, `maxAssets`, `maxUsers` or `suspendedAt` to org admins, and never the
  new columns.

**Upgrade notes**

Before deploying:

- Mind the order. The migration only adds two nullable columns, and it reaches the shared
  database only when the production (master) build runs `prisma migrate deploy`. Until
  then, any 0.15.0 code against that database fails on organization reads (register,
  setup, pages using `getOrganizationContext`, billing checkout). That covers a Preview
  deployment of `development` or of this branch, and `next dev` with a `.env` that
  points at the database. So release to production promptly after merging to
  `development`, or apply the additive migration to the shared database first
  (`prisma migrate deploy` from a trusted shell).

After deploying (SaaS database only, never a self-hosted one):

- Dry run, with the deployment's real `SELF_HOSTED` value:

  ```bash
  bun scripts/backfill-entitlements.ts --schema <schema> --deployment-self-hosted <true|false>
  ```

  It prints one JSON line per organization (`currentAccess`, `proposed`, `losesFeatures`,
  usage, `overLimit`, `storedValid`) and a summary. `losesFeatures` lists what the
  organization loses when phase 1b switches enforcement on; through 0.15.0 only API keys
  and procurement were enforced per plan. The summary counts `unset` organizations
  (what `--apply` fills) and `invalid` ones (a stored value that fails the entitlements
  schema; it is reported and never overwritten). The script requires `DATABASE_URL` to be
  a `postgres://` or `postgresql://` URL that names host, port and database explicitly,
  with none of the `host`, `hostaddr`, `port`, `dbname` or `service` query parameters,
  and refuses to run otherwise, so the printed target always matches the database it
  connects to.

- Decide per organization. An organization that needs different entitlements than its
  legacy plan maps to gets them by SQL before `--apply`, in the SaaS schema, in the shape
  of `proposed` (another shape shows up as `invalid`):
  `UPDATE "<schema>"."organizations" SET "entitlements" = '<json>' WHERE "id" = '<uuid>'`.
  The script never touches a row that already holds entitlements. Then apply with the
  printed target:

  ```bash
  bun scripts/backfill-entitlements.ts --schema <schema> --deployment-self-hosted <true|false> --apply --confirm "<target>"
  ```

  Without `--apply` the script is a dry run (`--dry-run` says so explicitly), `--apply`
  needs `--confirm` with the printed target, and `--confirm` without `--apply` is
  rejected. Re-running is safe; a row whose plan changed after planning is skipped.

- Gate to phase 1b (all of it, on the SaaS database):
  - Record the production and Preview values of `SELF_HOSTED` and `STRIPE_*`.
  - If production ran with `SELF_HOSTED=true`, its organizations were effectively
    unrestricted: decide per organization in the dry-run output before applying.
  - Re-run the apply right before the switch, then a dry run: its summary must show
    `"unset":0` and `"invalid":0`.
  - Preview has its own database or the full cloud environment.
  - `SUPER_ADMIN_EMAILS` is set.

## [0.14.0] - 2026-10-11

Phase 0 of the SaaS boundary work
(`docs/superpowers/specs/2026-10-06-phase0-tenant-security-design.md`): closes the
cross-tenant and privilege holes that exist independent of billing. The BetterAuth
`update-user` mass-assignment fix shipped separately as 0.13.2. Self-hosted
single-organization behaviour is unchanged. **Read the upgrade notes below before
deploying a multi-organization instance.**

### Security

- **Workflows and custom fields belong to one organization.** Automation rules and
  custom field definitions had no owner: any org admin could list, edit and delete
  every organization's rules and definitions, and the nightly workflow run executed
  every rule against every organization's assets, licences (including keys) and
  consumables. Both tables now carry `organizationId` (migration
  `20261007_scope_automation_custom_fields`). Routes, the settings page, asset
  details, advanced search and `POST /api/custom-fields/values` see only the caller's
  organization (404 across organizations; a user with no organization sees nothing).
  The workflow engine runs an organization's own rules on its own data, skips
  locked-out organizations, and constrains rule actions to the rule's organization
  (status changes, notifications, tickets, webhooks). `triggerWebhook` without an
  organization now reaches only global webhooks instead of every tenant's; every call
  site passes the acting organization.
- **Super-admin fails closed, and the address cannot be claimed.**
  `requireSuperAdmin` let every org admin through when `SUPER_ADMIN_EMAILS` was unset.
  Now, with the variable set, the address must match case-insensitively and be held by
  exactly one user; unset, it works only while the database has at most one
  organization. Emails are trimmed, lower-cased and checked for duplicates and
  reserved addresses on the profile, add-user, register, CSV import, SCIM, LDAP sync
  and invite-accept write paths. The OIDC and SAML callbacks, `/api/setup` and
  BetterAuth's own OAuth sign-up are still open (`TECHNICAL_DEBT.md` items 54, 55, 61). Org admins receive only org-scoped settings data; the
  platform tabs (General, Email, Freshdesk, Notifications, SSO, LDAP, Intune,
  Integrations, Organizations, Rate Limits) are not rendered for them, including via
  `?tab=`. Setting PUTs accept an allow-list of keys and never store the masked
  placeholder. Freshdesk ticket routes, global webhooks, edits of global roles and
  the rate-limit admin view are super-admin only; SSO and LDAP settings are
  operator-level and no longer depend on a plan feature.
- **Public sign-up is closed by default and invites are hardened.**
  `POST /api/auth/register` created an organization and admin on every instance. It
  now answers 404 (and `/register` redirects to `/login`) unless
  `ALLOW_PUBLIC_SIGNUP=true`; BetterAuth's own sign-up is disabled as a second layer.
  Invites can be accepted only while `pending`, the role must belong to the inviter's
  organization or be a global role, the user limit is re-checked on accept, and an
  existing user who accepts into another organization loses the admin flag, all of
  their roles (global ones included) and their department.
- **Suspension and lock are enforced.** An inactive organization is `locked_out`
  first; a suspension is `read_only` for 14 days and `locked_out` afterwards.
  `getAuthUser` loads the status with the user, so guards need no second query. Every
  mutating route calls `requireWritableOrg` (403 `org_read_only`); a test compares, per
  route file, the number of calls with the number of mutating exports and fails on a
  shortfall unless the file is on the named allow-list (auth flows, sign-out,
  change-password, own preferences, billing portal, checkout and webhook, setup, SCIM,
  the SAML callback, invite accept, read-style POSTs such as label PDFs and connectivity
  tests). Locked-out organizations get 403 `org_locked` from the API guards and from
  the former raw-session routes. SCIM answers a SCIM-format 403 (no `code`) for a
  locked-out organization and also blocks its non-GET requests while it is read-only.
  Members are
  redirected to `/suspended` on every page (sign-out, plus "Manage subscription" for
  admins; the CSP allows the Stripe portal as a form target). Tenants can no longer
  change their own `isActive`, and an organization update no longer silently sets it
  to true. Billing: a cancellation sets only `suspendedAt` (`isActive` stays the
  operator's lock), reactivation and a completed checkout clear it, and the billing
  portal and checkout stay reachable for a suspended admin. Self-hosted instances are
  always `active`.
- **Denials are typed.** Guards throw `ForbiddenError` or `UnauthorizedError` with a
  machine-readable `code` (`org_locked`, `org_read_only`, `not_admin`,
  `not_super_admin`, `insufficient_permission`, `api_key_scope`, `request_permission`,
  `feature_not_entitled`, and `unauthorized` on a 401). Routes answer 401 or 403 with `{ error, code }` instead of
  a 500 or a bare "Forbidden", so clients can tell a denial from an outage.
- **The offline queue keeps secrets out and no longer loses refused changes.** The
  service worker never queues `/api/auth/*`, HEAD or OPTIONS, multipart bodies, the
  credential-bearing routes (add user, setup, admin settings, SCIM, team invite) or
  bodies with secret-looking fields, and stores only allow-listed headers. Queued
  changes are stamped with the signed-in user, replay only for that user, and the
  queue is cleared on sign-out. Replay no longer loops back through the service
  worker. 2xx counts as synced; 400 and 404 are dropped and reported; 429 and 5xx are retried
  (three attempts in total), stopping at the first 429; any other status (401, 403, 409
  and 422, but also an unexpected 3xx or 405) is kept as blocked, listed in the
  indicator with the server's code and message, and discardable. The toast reports synced, blocked and failed counts separately, and
  the mobile sync service uses the same classification.
- **More cross-tenant holes closed**, found while implementing the above: stock
  alerts, roles (including `organizationId` mass assignment on role edits and
  members of global roles), webhooks, tickets (assignee must belong to the
  organization), departments (a body-supplied organization is ignored), users,
  audit campaign completion and the asset-checkout and licence-seat record checks
  are scoped to the caller's organization. Ten server-rendered pages loaded other
  organizations' data (reports, admin tickets and users, consumable and component
  details and pickers, user edit and settings, reservations, depreciation settings);
  they are scoped now, and user lookups no longer send password, LDAP or SCIM fields
  to the client. Organization-less admins fail closed.
- **Raw error text is gone from responses.** Database, upstream (Freshdesk, storage,
  Intune) and CSV-import row errors no longer reach the client; details go to the
  server log and the client gets a fixed message.
- **Case-insensitive email checks are exact.** They compare `lower(email)` as a bound
  parameter instead of a pattern match, so `_` and `%` in an address are never
  wildcards.
- **The status workflow is per organization.** `status_transitions` has no owner of its
  own, so the workflow admin routes, `GET /api/status-transitions` and the status
  update read and wrote every tenant's transitions; one tenant defining a single
  transition made `PUT /api/asset/updateStatus` answer 400 "not allowed" for every
  other tenant, and a status could be set from another tenant's status type. Transitions
  are now matched through the organization of both statuses, creating one requires both
  statuses to be yours (400), deleting someone else's answers 404, the "is a workflow
  defined" check counts only your own, and the target status (by ID or by name) must
  belong to your organization.
- **More ID-addressed writes are scoped.** Completing a maintenance schedule,
  activating an audit campaign, commenting on a ticket (which emailed the ticket's
  creator in another tenant) and re-pointing a user asset accepted any ID of any
  tenant. They resolve the target through the caller's organization and answer 404
  before writing or emailing. A maintenance assignee must belong to the organization,
  and completing a schedule never emails an assignee of another one.
  The request, approval, return and self-return flows set the Pending, Active and
  Available status from the asset's organization instead of any tenant's.
- **Callers without an organization get nothing.** The audit log list and revert, asset
  attachment delete and patch, maintenance schedules, user asset and accessory lists,
  requests and the user validation endpoint applied their organization filter only
  when the caller had an organization, so an org-less user (LDAP, OIDC and SAML users
  today) could read, revert, delete or edit every tenant's rows. They answer 404 or an
  empty result without querying.
- **GDPR retention is super-admin only.** The retention settings are one file for the
  whole deployment and the cron applies them to every tenant's audit logs, yet any
  org admin could write them (set 1 day and the next run erases every audit trail).
  Org admins now see the values read-only.
- **A CSV user import cannot create admins unless the importer is one.** A role with
  `import:execute` could fill the `isadmin` column; the column is ignored for importers
  who are not admins.
- **The depreciation forecast no longer adds up other tenants' assets.**
  `/api/reports/advanced` scopes the categories and the assets it includes.
- **The stored webhook secret is never returned.** Webhook responses carry `hasSecret`
  instead of the encrypted value (global webhooks are listed to every tenant). Editing a
  webhook keeps its secret unless a new one is entered.

### Changed

- The destructive database tests (`scope-automation-migration`, `user-email-query.db`)
  run only with `ALLOW_DESTRUCTIVE_DB_TESTS=1`, no longer on any localhost
  `DATABASE_URL`; CI sets it for its throwaway Postgres.
- Org admins can no longer edit global roles (those with no organization); only
  super-admins can, and only super-admins can create global webhooks and roles.
- Guarded routes answer 403 with `{ error, code }` where some used to answer a bare
  "Forbidden" (for example the team invite route), so UI code that matches the old
  body text needs a look.
- An advanced-search filter on a custom field outside the organization's definitions
  matches nothing instead of being ignored.
- Custom field definitions accept the six field types the UI offers (`text`, `number`,
  `date`, `checkbox`, `select`, `textarea`) and the entity types `asset`, `accessory`,
  `consumable`, `licence`, `component` and `kit` (British spelling; `license` is
  rejected). A full update that resends another type or entity type is rejected.
- A change queued offline is still answered with HTTP 202, as before; callers treat
  that as success (see `TECHNICAL_DEBT.md`, item 58).

### Fixed

- Editing a select custom field no longer blanks its options.
- Automation rule names are capped at 200 characters (the column size) instead of
  failing with a 500.

**Upgrade notes**

Before deploying:

- Set `ALLOW_PUBLIC_SIGNUP=true` on every deployment that should keep public sign-up
  (the hosted SaaS: "Start free" and the pricing buttons point at `/register`).
  Without it `/register` redirects to `/login` and the register API answers 404.
  Self-hosted installs need nothing.
- Set `SUPER_ADMIN_EMAILS` on every multi-organization deployment. With the variable
  unset and more than one organization nobody is a super-admin, and the platform
  settings (SSO, LDAP, Freshdesk, integrations, organizations, rate limits) become
  unreachable. Keep super-admin accounts in the operator organization, and make sure
  no second account has the same address in a different case.
- List the organizations migration `20261007b_reopen_billing_suspended_orgs` will
  reopen, and confirm each was a billing lock:
  `SELECT id, name FROM organizations WHERE "isActive" = false AND "suspendedAt" IS NOT NULL`.
  The old Stripe webhook locked cancelled organizations that way; they follow the
  14-day read-only rule afterwards (and are locked out again once it has passed).
  Re-lock any organization an operator had switched off on purpose through
  `isActive`.
- Migration `20261007_scope_automation_custom_fields` backfills the new columns. With
  one organization everything is assigned to it. With several, rules go to their
  creator's organization, and **rules whose creator has no organization are
  deactivated**. A custom field definition used by several organizations is cloned
  per organization and its values repointed; **definitions that hold no values stay
  unscoped and become invisible**. Their count is raised as a database notice
  ("Custom field definitions left unscoped"); the Prisma CLI may not show server
  notices, so also run the queries under "After deploying".
- Check the custom field definitions against the accepted sets; a full update of any
  definition outside them is rejected (400) until an admin fixes it:
  `SELECT id, name, "entityType", "fieldType" FROM custom_field_definitions WHERE "fieldType" NOT IN ('text','number','date','checkbox','select','textarea') OR "entityType" NOT IN ('asset','accessory','consumable','licence','component','kit')`.
- The status workflow is per organization now. Transitions between two statuses of one
  organization keep working for that organization only; a transition whose statuses
  belong to different organizations, or to none, is no longer enforced for anyone. List
  them and delete or recreate them: `SELECT t.id, f."statustypename" AS "from", f."organizationId" AS "fromOrganization", g."statustypename" AS "to", g."organizationId" AS "toOrganization" FROM status_transitions t JOIN "statusType" f ON f."statustypeid" = t."fromStatusId" JOIN "statusType" g ON g."statustypeid" = t."toStatusId" WHERE f."organizationId" IS NULL OR g."organizationId" IS NULL OR f."organizationId" <> g."organizationId"`.
  An organization with no transitions of its own is unrestricted, also when another
  organization had defined some.
- GDPR retention settings can only be changed by a super-admin. If an org admin changed
  `data/gdpr-settings.json`, review it before the next retention cron run.
- Rehearse `prisma migrate deploy` on a restored copy of production first. The
  production database is shared with other applications: run `migrate deploy` only,
  never `migrate reset` or `db push`. Preview deployments must not use the production
  database.

After deploying:

- Check what the scoping migration left unowned and decide what to do with it:
  `SELECT id, name, "entityType" FROM custom_field_definitions WHERE "organizationId" IS NULL`
  (invisible to every organization) and
  `SELECT id, name FROM automation_rules WHERE "organizationId" IS NULL` (deactivated;
  they cannot run until reassigned).
- Open `/suspended` with a locked test organization and check the sign-out and
  billing portal buttons.
- Queue entries written by an older service worker have no owner: they are kept as
  blocked ("unknown owner") and each user discards them once; old entries for
  `/api/auth/*` are removed automatically.
- Workflow rules created in the UI are still not executable by the engine (a
  pre-existing format mismatch, `TECHNICAL_DEBT.md`, item 67).

## [0.13.2] - 2026-10-06

### Security

- **Users can no longer change their own admin flag, organization or account
  status.** BetterAuth's `POST /api/auth/update-user` accepted the app's custom
  user fields (`isadmin`, `canrequest`, `organizationId`, `departmentId`,
  `authProvider`, `isActive`, `password`) from any signed-in user, so a user
  could make themselves an admin or move into another organization. These
  fields are now marked `input: false` and are written only by the app's own
  routes and sign-in hooks. Users can still update their own username and last
  name.

## [0.13.1] - 2026-10-05

### Fixed

- **Microsoft sign-in users now appear in the app.** Users created by an OAuth
  sign-in had no organization, so every org-scoped page hid them. They are now
  assigned to `SSO_DEFAULT_ORGANIZATION_ID`, but only when `MICROSOFT_TENANT_ID`
  is pinned to a single tenant and the org has free user seats. Otherwise the
  sign-up is refused. Run `sql/upgrade/2026-10-05-sso-users-org-backfill.sql`
  once to fix users created before this release.

## [0.13.0] - 2026-10-04

### Changed

- **License changed from MIT to the Functional Source License 1.1, MIT Future
  License (FSL-1.1-MIT).** Self-hosting for your own organisation stays free
  with every feature. Offering Asset Tracker to others as a competing
  commercial product or hosted service is no longer permitted. Each release
  becomes MIT two years after it is published. v0.12.0 and earlier remain
  available under MIT. Marketing, docs, SEO and OpenAPI metadata now say
  "source-available" instead of "open source".

## [0.12.0] - 2026-10-01

### Added

- **Optional marketing/app domain split.** Set `NEXT_PUBLIC_MARKETING_URL` to
  serve the marketing site on its own host while the app stays on
  `BETTER_AUTH_URL`, from the same deployment. Cross-host requests are
  307-redirected, the app host root goes to login and is excluded from indexing,
  and canonicals, sitemap and OG metadata use the marketing origin. Session
  cookies stay on the app host. An invalid split config fails at startup. Unset
  (the default) changes nothing.

### Fixed

- `robots.txt` and `sitemap.xml` are served without authentication; crawlers
  were previously redirected to the login page.

## [0.11.0] - 2026-09-30

### Changed

- **Marketing site redesign.** Landing, pricing, terms and privacy use a new
  technical design (hairline grid, mono type, lime accent) in light and dark.
  Product visuals are coded mocks with consistent sample data; schematic feature
  cells and an ASCII illustration replace the icon cards. The invented usage
  statistics are removed, and every feature claim is backed by the codebase.
- Marketing pages live in a `(marketing)` route group with scoped `.mkt` theme
  tokens; the app's theme is unaffected. URLs are unchanged.
- The OG image matches the new look.
- README and docs link to the canonical repository `LucaGerlich/asset-tracker`.

### Fixed

- The theme no longer flashes on load: next-themes' pre-hydration script now
  receives the CSP nonce instead of being blocked.
- The OG image is served without authentication, so link previews work.
- The theme toggle button has an accessible name.
- Landing FAQ states the real Starter limits (100 assets, 3 users).
- Self-host commands on the marketing site select the `with-db` compose profile
  and run inside the cloned directory.
- Marketing pages: the skip link works, the sample table is keyboard-scrollable
  on narrow screens, and copied commands exclude the `$` prompt.

## [0.10.0] - 2026-09-08

### Changed

- **MFA enrolment now runs on BetterAuth's `twoFactor` plugin end to end.** The
  settings page enables, verifies, disables and regenerates backup codes through the
  plugin client, so the flag the login gate checks is finally the one enrolment
  writes. **Users who had MFA enabled must enrol again** (the previous flag was never
  enforced at login). LDAP/SSO accounts can enrol without a local password; backup
  codes are stored encrypted. Enrolment, removal, regeneration and TOTP/backup-code
  logins are written to the audit log; the credentials login audit no longer fires
  before the second factor is verified.
- Compliance dashboard: the "User Authentication Controls" check reports real
  two-factor coverage instead of "not yet implemented".

### Security

- Compliance dashboard counts (users, assets, audit logs) are scoped to the caller's
  organization; they were computed across all tenants.
- Vercel builds run `prisma migrate deploy` only when `VERCEL_ENV=production`.
  Preview builds used to migrate whatever database the Preview environment pointed
  at, which on the personal deployment was production.

### Removed

- Custom `/api/auth/mfa/{setup,verify,disable}` routes, `lib/mfa.ts`, the
  `otplib` dependency, the `user.mfaEnabled/mfaSecret/mfaBackupCodes` columns
  (migration `20260908_betterauth_two_factor`) and the unused `encryptArray` helpers.

## [0.9.6] - 2026-09-07

### Security

- Scope the unpaginated `GET /api/statusType` cache key by organization (one
  tenant's status names were served to every tenant for up to five minutes)

### Fixed

- DB-backed cache and lockout suites now pass in CI: keys are cleared before every
  test, TTL tests use a real 1-second TTL instead of fake timers (expiry is decided by
  Postgres `NOW()`), the lockout doubling check tolerates statement drift, and the
  env-validation test removes the CI-injected `DATABASE_URL` explicitly
- Fresh-database `prisma migrate deploy` verified locally and in CI (issue #86)

### Docs

- TECHNICAL_DEBT.md: every deferred item re-verified against the code; strict-mode,
  timestamp and loading.tsx figures corrected; item 29 raised to critical; items
  33–52 added (advertised-but-unfinished features, structural debt) plus a list of
  repository loose ends (issue #86 root cause, stale stash/branches/draft PRs)

## [0.9.5] - 2026-09-02

Release-readiness audit: seven review agents, seven fix agents, ~60 fixes.

### Security

- Organization-scope all 19 by-ID getters in the data layer (17 detail/edit pages
  were readable cross-tenant by UUID) and the EULA template getters/routes
- Close IDOR gaps: organizations/[id] GET (per-org isadmin bypass), asset attachment
  file route (failed open without org), dashboard widget PUT, advanced reports
- Verify OIDC ID token signatures against the IdP JWKS (jose); link accounts only on
  externalId or IdP-verified email
- HTML-escape email template variables; validate Freshdesk domain; encrypt and mask
  Slack/Teams webhook URLs; strip mfaSecret/mfaBackupCodes/ldapDN from user responses
- Cap procurement receivedQty and list limits; make setup guard atomic
- Refuse to boot production with missing or weak required env vars
- Update better-auth to 1.6.30 and all dependencies within their semver ranges
  (0 production advisories, was 1 critical / 53 high)
- Remove orphaned unauthenticated /api/auth/mfa/validate route

### Fixed

- Regenerate stale bun.lock (frozen install and every CI job were failing)
- Docker build: bun + bun.lock, node 22, no migrate in build stage, HEALTHCHECK,
  one-shot migrate compose service
- set-schema.mjs normalizes the schema name per file; committed migrations consistent
- Sentry tunnel /monitoring no longer redirected to /login; overdue-returns cron registered
- CI runs on the development branch; dead demo-reset workflow removed
- Type-check clean including test files; DB-gated suites run in CI with Postgres
- Client: TCO report / role removal / maintenance loads surface errors; accessible
  names on icon-only buttons and the photo lightbox

### Removed

- 14 never-imported components, db-resilience.ts, deleteUser(), tests/setup/prisma-mock.ts,
  the NextAuth-era deployment guide

### Docs

- Deployment guides corrected to BETTER_AUTH_* and the bun toolchain; CHANGELOG
  backfilled 0.5.0–0.9.4; .env.example documents every key the code reads;
  TECHNICAL_DEBT.md rewritten with open decisions (MFA, SSO, strict mode)

## [0.9.4] - 2026-07-07

### Fixed

- **Authentication & cron authorization** — harden auth guards and cron secret enforcement
- **Org scoping** — enforce multi-tenant scoping across all API routes and data layer
- **UI dead-ends** — repair client-side error handling and broken navigation flows
- **Cache invalidation** — fix list, count, and reference cache invalidation on mutations
- **Concurrency & data integrity** — resolve races in checkout and state transitions
- **Plan gating** — close security bypasses in feature gate validation

## [0.9.3] - 2026-06-11

### Added

- **Clickable entity names** — make asset/accessory/consumable/licence names clickable to detail pages

## [0.9.2] - 2026-06-11

### Changed

- **Hero + grouped redesign** — apply detail page hierarchy redesign to accessory and component pages

## [0.9.1] - 2026-06-11

### Added

- **Lazy image loading** — add skeleton placeholders for entity images
- **Detail page redesign** — reorganize asset detail page for clearer visual hierarchy

### Changed

- **Component form** — replace inline selects with reusable SelectWithQuickCreate component

### Fixed

- **S3 bundling** — statically import S3 provider for serverless builds

## [0.9.0] - 2026-06-10

### Added

- **Per-org S3 storage** — route entity attachments through organization-scoped S3 buckets
- **Entity image uploads** — add image support for accessories, consumables, and components
- **Storage config tab** — admin settings to configure per-org storage providers and credentials
- **Entity attachment model** — track attachments with MIME validation and per-org scoping

### Fixed

- **MIME type handling** — harden asset attachments against content-type confusion attacks
- **Storage error messages** — surface real encryption key errors instead of generic messages
- **IDOR protection** — restrict attachment routes to org membership verification

## [0.8.0] - 2026-06-01

### Added

- **Aislop quality gate** — integrate code quality linter configuration

### Changed

- **BetterAuth trustedOrigins** — support all Vercel URL variants (preview, staging, production)

### Fixed

- **React Compiler errors** — resolve compilation errors in mobile-specific hooks
- **Code quality** — 30+ improvements across pages, components, API routes, and libraries
- **Type safety** — improve error handling and type annotations throughout codebase
- **Dependencies** — update Prisma, Next.js, and patch 15 security vulnerabilities

## [0.7.1] - 2026-05-19

### Added

- **SEO infrastructure** — sitemap, robots.txt, JSON-LD schema, OG meta tags
- **Landing page optimization** — keyword-focused content and FAQ section

## [0.7.0] - 2026-05-08

### Added

- **Procurement workflow** — full lifecycle from request to delivery with approval gates
- **Trial flow** — time-limited trial periods for SaaS orgs
- **TCO dashboard** — total cost of ownership tracking by asset category
- **Billing management tab** — usage bars, plan comparison, and limit visualization
- **Plan feature gating** — PlanGate component to restrict features by subscription tier

### Fixed

- **Build command** — read admin settings tab from URL for deep linking
- **Admin nav flash** — prevent non-admin navigation flicker on page load
- **Schema detection** — use actual detected schema instead of hardcoded source

## [0.6.0] - 2026-05-05

### Added

- **Organization suspension** — disable orgs with configurable grace period
- **Quota enforcement** — enforce per-org limits on users, assets, and data
- **Organization defaults** — seed default categories, locations, and settings per org
- **Shared table scoping** — scope 10+ shared tables to organization context

### Changed

- **Admin settings UX** — make sidebar fixed with independent scroll

### Fixed

- **Org access** — gate global settings behind superadmin check
- **Org-scoped endpoints** — fix cross-tenant IDOR on org CRUD, GDPR, Freshdesk routes
- **Sign-up blocking** — restrict user registration on self-hosted instances

## [0.5.3] - 2026-05-05

### Fixed

- **Org scoping** — ensure shared table references use canonical schema qualification (`"assettool"."cache"`)

## [0.5.2] - 2026-04-30

### Security

- **Org security** — prevent cross-tenant updates/deletes and GDPR access bypasses
- **Admin endpoints** — enforce org scoping on all admin write operations

### Fixed

- **Type system** — cast Prisma models to unknown for dynamic model access
- **Response types** — widen withHeaders to accept Response and NextResponse

## [0.5.1] - 2026-04-28

### Security

- **OIDC/SCIM/CSV injection** — close authentication and import security gaps
- **Attachment IDOR** — harden routes against cross-tenant access

### Fixed

- **Silent error catches** — replace with logged handlers in async operations
- **API timeouts** — add configurable timeouts to prevent hanging requests
- **UI quality** — improve accessibility and error handling in components

## [0.5.0] - 2026-04-22

### Added

- **Microsoft Intune device sync** — auto-import managed devices from Graph API with conflict resolution
- **Intune admin settings** — tenant ID, client credentials, test connection, sync controls
- **IntuneSyncLog audit trail** — track status, device counts, errors, duration per sync
- **Asset external tracking** — externalId and externalSource fields for MDM-synced devices
- **Intune cron job** — daily sync at 8 AM UTC via `/api/cron/intune-sync`
- **Help/FAQ page** — user-facing help documentation
- **Intune webhook** — publish `intune.sync_completed` events to Slack/Teams

## [0.4.0] - 2026-04-22

### Added

- **Microsoft Intune device sync** — auto-import managed devices from Intune via Graph API. App-only auth (client credentials), paginated device fetch, conflict resolution by externalId/serialNumber. Auto-creates manufacturers, models, and categories by OS/device type (iPhone, iPad, Mac, Windows Laptop/Desktop, Android, Chromebook, etc.)
- **Intune admin settings tab** — Tenant ID, Client ID, Client Secret (encrypted), Test Connection, Sync Now buttons, auto-sync toggle
- **IntuneSyncLog audit trail** — tracks status, device counts, errors, duration for every sync
- **Asset external tracking** — `externalId` + `externalSource` fields on asset model for MDM-synced devices
- **Intune cron** — daily sync at 8 AM UTC via `/api/cron/intune-sync`
- **Intune webhook + Slack/Teams** — `intune.sync_completed` event with device count notifications

## [0.3.0] - 2026-04-21

### Added

- **Scheduled reports via email** — `ReportSchedule` model with per-user subscriptions for 4 report types (summary, depreciation, warranty, TCO). Daily/weekly/monthly frequency, CSV/XLSX format. Cron at 7 AM UTC generates and emails reports with download links
- **Report subscriptions UI** — manage subscriptions in user settings with add/toggle/delete controls
- **Temporary access grants** — `accessExpiresAt` field on users. Cron at 7:30 AM auto-deactivates expired users with email notifications (7-day warning, 1-day warning, expiry notice to user + org admins)
- **Access expiry badge** — color-coded badge on user detail page (green >30d, yellow 7-30d, red <7d, gray expired)
- **Access expiry date picker** — admin-only field on user create/edit forms with clear button

### Changed

- **Prisma** — updated from 7.6.0 to 7.7.0 (client, CLI, adapter-pg)
- **Export utilities** — `generateCSV()` and `generateXLSX()` now exported for reuse by report generator

## [0.2.1] - 2026-04-21

### Added

- **Auto-release GitHub Action** — creates GitHub Release with categorized release notes from conventional commits whenever package.json version changes

## [0.2.0] - 2026-04-17

### Added

- **TCO (Total Cost of Ownership) dashboard** — aggregates purchase + maintenance + licence costs by category. Dashboard widget + Reports tab with stacked bar chart and breakdown table
- **Asset health score** — composite 0-100 score from age, warranty, maintenance, and depreciation (4x25 points). Dashboard widget with distribution bar + bottom-5 list, per-asset API, health score section on asset detail page
- **Duplicate detection** — flags potential duplicates by same model+location (high confidence), similar serial numbers via Levenshtein distance (medium), similar names (low). Dashboard widget with confidence badges
- **Depreciation export** — 15-column accounting-friendly CSV/XLSX via `/api/export?entity=depreciation` with method, useful life, salvage %, current value, accumulated depreciation
- **Version display** — sidebar shows app version below user profile, auto-read from package.json

### Fixed

- **Migration ordering** — renamed `20260414_item_requests` and `20260414_item_request_returned` to `20260414a_`/`20260414b_` to fix alphabetical ordering in `prisma migrate deploy`

## Before 0.2.0

### Added

- **Show/hide password toggle on login** — eye-icon button reveals or hides the typed password on the sign-in form, matching the toggle already used on the user-edit form. Toggle is keyboard-skipped (`tabIndex={-1}`) and labelled for screen readers
- **Role-based dashboard** — non-admin users see "My Dashboard" with their assigned assets, pending requests, and open tickets
- **Reservation notifications** — admins receive email when users request assets; requesters receive email on approval/rejection
- **Ticket notifications** — email notifications on ticket assignment, comments, and status changes
- **Dashboard widgets** — Expiring Licences (color-coded by urgency) and Cost Overview (total value, average) widgets now functional
- **Checkout history on user profile** — shows last 20 checkout/checkin events with status badges
- **Bulk CSV import** for accessories, consumables, licences, and users (previously only assets and locations)
- **QR scanner action panel** — scanning shows asset details card with View Details, Check Out, and Scan Another buttons
- **Report charts** — Cost by Category and Asset Age Distribution added to the Breakdown tab
- **Maintenance completion notification** — emails assigned user with next due date after task completion
- **Accessory and licence detail pages** — `/accessories/[id]` and `/licences/[id]` with breadcrumbs and status badges
- **Not-found pages** for accessory, licence, and consumable detail/edit routes
- **Typed error classes** — `AppError`, `UnauthorizedError`, `ForbiddenError`, `NotFoundError`, `ValidationError`, `RateLimitError`
- **`getBaseUrl()` helper** — centralized URL resolution that throws in production if no URL env var is set
- **Database migration** — new indexes for audit_logs, maintenance_schedules, custom_field_definitions, notification_queue
- **Audit scan workflow** — live QR scan page for active audit campaigns with progress bar, continuous scanning, manual tag entry fallback, and found/missing reconciliation
- **Item templates** — `AssetTemplate` model with CRUD API; "From Template" dropdown on asset create form pre-fills category, manufacturer, model, status, location, supplier, specs, notes
- **Parametric search** — advanced search page at `/search` with entity type selector, dynamic filter rows (field + operator + value), custom field support, and paginated results
- **Booking calendar** — month-view grid calendar showing reservations as colored bars (green=approved, yellow=pending, red=rejected) at `/reservations`
- **Self-service user role** — non-admin users see only their assigned assets/accessories/licences on list pages; Maintenance, Audits, Import hidden from non-admin nav
- **Programmable label templates** — `{{placeholder}}` syntax with `{{#if field}}...{{/if}}` conditionals, live preview in admin settings, backward compatible with old field-array templates
- **Serial number auto-detect** — identifies Apple/Dell/Lenovo from serial patterns, auto-selects manufacturer and category on asset create form
- **Event log with revert** — `createAuditLogWithSnapshot` stores before/after JSON diffs; revert API restores previous state; revert button in audit log viewer for UPDATE actions
- **Sub-locations** — hierarchical parent-child locations with expandable tree table, parent dropdown in create/edit forms
- **Supplier website** — URL field on supplier model, clickable link in table
- **Smart auto-tags** — generates tags from `CATEGORY-MANUFACTURER-MODEL-0001`
- **Asset location map** — MapLibre GL map with auto-geocoding (OpenStreetMap Nominatim), emerald markers sized by asset count, stats overlay, dark/light theme
- **Recently Modified dashboard widget** — shows last 5 edited assets with relative timestamps
- **Quick Create dropdown** — sidebar button to create assets, accessories, consumables, licences, users, locations
- **Cross-browser QR scanning** — jsQR library replaces BarcodeDetector API for Safari/Firefox support
- **Umami analytics** — self-hosted tracking via `next/script` with `afterInteractive` strategy

### Changed

- **Notification dropdown — instant UI via `useOptimistic`** — mark-as-read, delete, mark-all-read, and delete-all now apply to the UI in the same frame the user clicks, instead of waiting for the server round-trip. Failed mutations auto-revert with a toast (rollback is automatic via React 19's `useOptimistic` when the surrounding transition ends without committing). Internally collapses the prior `notifications` + `unreadCount` `useState` pair into one source-of-truth `NotifState` driven by a typed reducer with four action variants, eliminating a class of dual-write desync bugs. "Mark all read" now fires one optimistic update + a single `Promise.allSettled` fan-out instead of N independent state updates that flickered the list. `unreadCount` is adjusted (not derived) because it represents the true server total, which can exceed the displayed limit of 10
- **Performance** — parallelized data fetching with `Promise.all()` on assets, asset detail, and user settings pages
- **Performance** — added 2-minute PostgreSQL cache to 10+ data functions (assets, accessories, consumables, licences, users, categories)
- **Performance** — reduced Sentry trace sampling from 100% to 10% in production
- **Performance** — optimized `pg.Pool` for serverless (max=3 connections, 10s idle timeout, 5s connection timeout, 30s statement timeout)
- **Performance** — deduplicated `orgWhere()` and `ensureCacheTable()` calls on cold starts
- **Performance** — dashboard `StatsWidget` now uses server-fetched counts instead of 3 full API calls
- **Database** — converted `rate_limits` table to UNLOGGED for reduced write overhead
- **Database** — schema-qualified all raw SQL table references (`"assettool"."cache"`, `"assettool"."rate_limits"`)
- **Database** — self-healing table creation if cache/rate_limits tables are missing
- **Accessories filter UI** — compact single-row layout replacing the multi-row filter design
- **Admin settings** — sidebar is now sticky with independent scroll
- **Compliance dashboard** — stub items show "Not Yet Available" instead of misleading "Needs Review"
- **CRON_SECRET** — now required in production (was optional)
- **Validation schemas** — consolidated `validation.ts` and `validations.ts` into single file with stricter schemas
- **API handler types** — added `NextRequest` type annotations to 64 handler functions across 31 files

### Fixed

- **Search injection** — replaced `to_tsquery` with `websearch_to_tsquery` in all 6 search routes
- **QR codes** — replaced hardcoded `192.168.0.81` with `NEXT_PUBLIC_APP_URL`
- **Date serialization** — cached dates (strings from JSONB) no longer crash `.toISOString()` calls
- **Referential integrity** — deleting a manufacturer/location/supplier/status/model referenced by assets returns 409 with count
- **Admin session staleness** — 3 admin settings routes now use `requireApiAdmin()` instead of cached cookie check
- **SCIM privilege escalation** — PATCH handler whitelist prevents setting `isadmin` via SCIM Operations
- **Import security** — CSV user import now generates random bcrypt password hash (was null)
- **Localhost fallbacks** — removed all `|| "http://localhost:3000"` patterns from SSO, invite, and magic link URLs
- **Dead code** — removed `/sentry-example-page`, unused `postData()` export, and `testData` import

### Security

- **Organization scoping** — added `scopeToOrganization` to all write endpoints (POST/PUT/PATCH) for assets, accessories, consumables
- **Ownership verification** — update/delete operations verify the record belongs to the caller's organization
- **Cross-tenant data leaks** — fixed advanced reports, stock alerts, checkout history, kits, components, licence seats, and organizations endpoints
- **Query limits** — added `take: 1000` to unbounded `findMany` in `getAsset` and `getUser` routes
- **DB_SCHEMA validation** — environment variable validated against `[a-zA-Z0-9_]` to prevent SQL injection
- **Webhook OPTIONS** — added authentication to previously unauthenticated endpoint
