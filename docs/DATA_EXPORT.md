# Data export

"Export everything" hands an organization all records and uploaded files the app
stores for it, in open formats. This page describes the format.

## Getting the export

An administrator of the organization downloads it in the browser, under
**Admin > GDPR Management > Data Export**. If the organization is locked, the
same card is on the **Organization Suspended** page. It works while the
organization is read-only or locked and does not depend on a plan. API keys
cannot use it, and it is off in demo mode. Every download is written to the
activity log when it starts, and file parts again when they are complete.
Downloads are limited per organization and hour: 10 of the data, 200 file parts.
The server prepares one data archive at a time and asks to wait meanwhile.

If no administrator can sign in any more, the operator of the installation can
write the same archives into a folder, from the root of the app and with its
environment:

```bash
bun scripts/export-organization.ts <organization id> <folder>
```

It needs the database, the uploads (the `uploads` folder or the `STORAGE_*`
variables) and `ENCRYPTION_KEY`. The Docker image does not contain it: run it from
a checkout of the same version. It ends with exit code 2 when files are missing.

The archives hold licence keys and personal data. Keep them safe.

## The archives

| Archive                            | Content                                         |
| ---------------------------------- | ----------------------------------------------- |
| `<slug>-data-<date>.zip`           | One JSON file per table and a `manifest.json`   |
| `<slug>-files-<number>-<date>.zip` | One part of the uploaded files, `manifest.json` |

The data archive is read from one snapshot of the database. The uploaded files
come in parts of about 100 MB or 500 files; a larger file is a part of its own.
A part is a fixed range of upload times, so files added or deleted while you
download do not move the boundaries of the list you loaded. A new list is cut
again: take all parts from the same list, and start again with part 1 after
reloading it. A file uploaded after you loaded the list is in none of its parts. A
download that broke off is not a valid ZIP file; download that part again.

## `manifest.json` of the data archive

| Field                   | Meaning                                                             |
| ----------------------- | ------------------------------------------------------------------- |
| `formatVersion`         | Version of this format, currently `1`                               |
| `appVersion`            | Version of the app that wrote the export                            |
| `exportedAt`            | When the export started                                             |
| `organization`          | `id`, `name` and `slug`                                             |
| `tables`                | Per table: `table`, `file`, `rows`, `omittedColumns`                |
| `uploads`               | Every uploaded file the parts should hold, see below                |
| `unreadableLicenceKeys` | Licence keys that could not be decrypted and are `null` in the data |
| `notes`                 | Sentences about what this export does not contain                   |

Each entry of `uploads` has `path` (its place in a file part), `kind` (`asset`,
`accessory`, `consumable` or `component`), `attachmentId`, `originalName`,
`size` in bytes and `uploadedAt`.

## `manifest.json` of a file part

| Field            | Meaning                                                        |
| ---------------- | -------------------------------------------------------------- |
| `formatVersion`  | `1`                                                            |
| `organizationId` | The organization                                               |
| `exportedAt`     | When the part was written                                      |
| `range`          | `after` and `until`: the upload range of this part             |
| `files`          | What is in the archive: `path`, `kind`, `attachmentId`, `size` |
| `missing`        | What could not be read, with a `reason`                        |

The reasons:

- `not_found`: the storage has no such file.
- `customer_storage_unreachable`: the organization's own storage could not be
  read and ours does not have the file. Check the storage settings and download
  the part again.

A file is at `files/<kind>/<attachment id>/<original name>`. Long names are cut
to 200 characters and characters that file systems refuse become `_`.
Thumbnails are not exported; they are made from the files.

## Matching files with records

`attachmentId` is the `id` of a row in `data/asset_attachments.json`,
`data/accessory_attachments.json`, `data/consumable_attachments.json` or
`data/component_attachments.json`, depending on `kind`. That row names the
record the file belongs to (`assetId`, `accessoryId`, `consumableId` or
`componentId`) and who uploaded it.

## Checking completeness

1. For every entry of `tables`, `data/<table>.json` holds `rows` records.
2. Every `path` in `uploads` of the data archive is in `files` of exactly one
   file part, with the same size.
3. No file part lists anything under `missing`.

A file deleted after the data archive was made is not in any later part, and a
file uploaded after it is not in `uploads`.

## Values

Each data file is a JSON array with one object per record; property names are
the column names. Dates and times are ISO 8601 strings in UTC. Exact numbers
such as prices are strings. Some text columns hold JSON as a string. References
are the ids of records in the other files.

## Tables

| Table                          | What it holds                                              | Omitted columns                            |
| ------------------------------ | ---------------------------------------------------------- | ------------------------------------------ |
| `organizations`                | The organization and its settings                          | `stripeCustomerId`, `stripeSubscriptionId` |
| `organization_storage_configs` | Its own file storage, without the access data              | `accessKey`, `secretKey`                   |
| `user`                         | People and their profiles                                  | `password`                                 |
| `departments`                  | Departments                                                |                                            |
| `roles`                        | Roles and their permissions                                |                                            |
| `user_roles`                   | Which person has which role                                |                                            |
| `user_preferences`             | Personal settings                                          |                                            |
| `notification_preferences`     | Which notifications a person wants                         |                                            |
| `saved_filters`                | Saved list filters                                         |                                            |
| `dashboard_widgets`            | Dashboard layout of each person                            |                                            |
| `team_invitations`             | Invitations to join                                        | `token`                                    |
| `api_keys`                     | API keys: name, scopes and use, never the key              | `keyHash`, `keyPrefix`                     |
| `scim_tokens`                  | Provisioning tokens: name and use, never the token         | `token`                                    |
| `asset`                        | Assets                                                     |                                            |
| `accessories`                  | Accessories                                                |                                            |
| `consumable`                   | Consumables                                                |                                            |
| `components`                   | Components                                                 |                                            |
| `licence`                      | Licences, with the licence keys in readable form           | `licencekeyHash`                           |
| `licence_seat_assignments`     | Who holds a licence seat                                   |                                            |
| `kits`                         | Kits                                                       |                                            |
| `kit_items`                    | What a kit consists of                                     |                                            |
| `asset_templates`              | Templates for new assets                                   |                                            |
| `asset_attachments`            | Files of assets                                            |                                            |
| `accessory_attachments`        | Images of accessories                                      |                                            |
| `consumable_attachments`       | Images of consumables                                      |                                            |
| `component_attachments`        | Images of components                                       |                                            |
| `userAssets`                   | Which person has which asset                               |                                            |
| `userAccessoires`              | Which person has which accessory                           |                                            |
| `userHistory`                  | History of hand-outs and returns                           |                                            |
| `asset_checkouts`              | Asset check-outs                                           |                                            |
| `consumable_checkouts`         | Consumables taken                                          |                                            |
| `component_checkouts`          | Components handed out                                      |                                            |
| `asset_reservations`           | Reservations                                               |                                            |
| `asset_transfers`              | Transfers between people or places                         |                                            |
| `item_requests`                | Requests for items                                         |                                            |
| `approval_requests`            | Approvals of requests and reservations                     |                                            |
| `eula_templates`               | Terms people accept before receiving an item               |                                            |
| `eula_acceptances`             | Who accepted them, with signature                          |                                            |
| `manufacturer`                 | Manufacturers                                              |                                            |
| `model`                        | Models                                                     |                                            |
| `supplier`                     | Suppliers                                                  |                                            |
| `location`                     | Locations                                                  |                                            |
| `statusType`                   | Status values                                              |                                            |
| `status_transitions`           | Allowed status changes                                     |                                            |
| `assetCategoryType`            | Asset categories                                           |                                            |
| `accessorieCategoryType`       | Accessory categories                                       |                                            |
| `consumableCategoryType`       | Consumable categories                                      |                                            |
| `licenceCategoryType`          | Licence categories                                         |                                            |
| `component_categories`         | Component categories                                       |                                            |
| `depreciation_settings`        | Depreciation per asset category                            |                                            |
| `custom_field_definitions`     | Your own fields                                            |                                            |
| `custom_field_values`          | Their values                                               |                                            |
| `label_templates`              | Label layouts                                              |                                            |
| `tickets`                      | Tickets                                                    |                                            |
| `ticket_comments`              | Comments on tickets                                        |                                            |
| `maintenance_schedules`        | Recurring maintenance                                      |                                            |
| `maintenance_logs`             | Maintenance done                                           |                                            |
| `purchase_requests`            | Purchase requests                                          |                                            |
| `purchase_request_items`       | Their lines                                                |                                            |
| `purchase_orders`              | Purchase orders                                            |                                            |
| `goods_receipts`               | Goods received                                             |                                            |
| `audit_campaigns`              | Inventory audits                                           |                                            |
| `audit_campaign_auditors`      | Who counts in an audit                                     |                                            |
| `audit_entries`                | Results per asset                                          |                                            |
| `stock_alerts`                 | Low stock alerts                                           |                                            |
| `automation_rules`             | Workflow rules                                             |                                            |
| `automation_action_marks`      | What a rule already did                                    |                                            |
| `asset_events`                 | Asset changes waiting for workflow rules                   |                                            |
| `report_schedules`             | Report emails                                              |                                            |
| `notification_queue`           | Notifications and mails, without their text                | `body`, `lastError`                        |
| `import_jobs`                  | Past imports                                               |                                            |
| `webhooks`                     | Webhooks and their addresses, without the signing secret   | `secret`                                   |
| `webhook_deliveries`           | What was sent to your webhooks, without their answers      | `response`, `error`                        |
| `intune_sync_logs`             | Runs of the Intune sync                                    |                                            |
| `ldap_sync_logs`               | Runs of the directory sync                                 |                                            |
| `audit_logs`                   | Activity log; links and keys quoted in details are blanked |                                            |

Two tables hand out fewer rows than the database holds: `audit_logs` has the
entries the organization can see in the app, not what people outside it wrote
about it, and `webhook_deliveries` has the deliveries to its own webhooks.

## Not exported

- Sign-in records: linked sign-in accounts, sessions, two-factor secrets and
  one-time links. They mean nothing outside this installation.
- Settings and mail templates of the whole installation, which no organization
  owns.
- Short-lived caches and counters for rate limits and failed sign-ins.
- Thumbnails.
- On installations without the hosted service, rows that carry no organization,
  for example created by a directory or device sync that runs without one.
- Files in a storage that was connected once and then switched off or replaced.
  They appear under `missing`.

## Format versions

- `1`: the format on this page. A new version number means a change that can
  break a program reading the export. New tables and columns do not.
