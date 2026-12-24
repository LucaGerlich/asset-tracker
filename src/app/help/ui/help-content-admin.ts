import type { HelpSection } from "./help-types";

export const adminSections: HelpSection[] = [
  {
    title: "Administration",
    description: "User management, roles, and settings",
    adminOnly: true,
    items: [
      {
        question: "How do I add a new user?",
        answer:
          "Go to Users and click Create. Choose Generate password, Set manually or Invite only. Every new account needs a username and an email address. In all three modes the user receives an email with a link to set their own password. Invite only sets no password until then, and a generated password is also shown to you. You can also import users from a CSV file.",
        links: [
          { label: "Create user", href: "/user/create" },
          { label: "Import", href: "/import" },
        ],
      },
      {
        question: "How do roles and permissions work?",
        answer:
          "Create roles under Admin Settings > Roles with permissions such as asset:view, asset:create or license:assign. Assign roles on a user's edit page, and the user gets all permissions of those roles. Users without any role get the Standard User permissions. Search, detail data and reports show only what those permissions let a user view.",
        links: [{ label: "Roles", href: "/admin/settings?tab=roles" }],
      },
      {
        question: "What are temporary access grants?",
        answer:
          "Set Access Expires on a user account. From that time on the user cannot sign in or use the API, a daily job then deactivates the account, and warning emails go out 7 days and 1 day before to the user and the organization's admins. This suits contractors and temporary staff. You cannot set it on your own account, and at least one administrator always stays without an expiry date. Should the access of the only remaining administrator run out, the daily job removes the date instead and tells them by email.",
        links: [{ label: "Users", href: "/user" }],
      },
      {
        question: "How do automation rules work?",
        answer:
          "Open Workflows and click Create Rule, choose a Trigger and one or more actions: Send Email, Send Notification, Create Ticket, Update Status (for triggers about an asset) or Webhook (one of your own webhooks, added under Admin Settings > Webhooks). Fill in every field; subjects, titles and texts can use the placeholders listed in the form. Asset Status Change rules run right after a status changes, however it is changed (changes made by a rule start no rules). The other rules are checked once a day and act once per record and due date (low stock: again after the stock has recovered). Switching a rule off and on repeats nothing; a changed action runs again for records that are still due. A rule with missing details is marked as incomplete and does not run; edit it to complete it. When a chosen person, status or webhook is gone, the list says so and only that action is skipped. A failed action is shown under the rule as its last error. The form has no conditions, so a rule matches every record of its trigger. On the hosted service this needs workflow automation in your plan.",
        links: [
          { label: "Workflows", href: "/admin/workflows" },
          { label: "Webhooks", href: "/admin/settings?tab=webhooks" },
        ],
      },
      {
        question: "How do API keys work?",
        answer:
          "Open Admin Settings > API Keys and click Create API Key. Enter a Name, an optional Expiration Date and the scopes, and copy the key right away because it is shown only once. Send it as Authorization: Bearer followed by the key. A key never has more rights than its owner and does not work on every endpoint; API Docs shows what each documented endpoint accepts. On the hosted service this needs API keys in your plan.",
        links: [
          { label: "API Keys", href: "/admin/settings?tab=api-keys" },
          { label: "API Docs", href: "/api-docs" },
        ],
      },
      {
        question: "How do I configure email notifications?",
        answer:
          "On the hosted service only the platform operator can see the Email tab. On a self-hosted installation a super admin opens Admin Settings > Email, chooses Brevo, SendGrid, Mailgun, Postmark or Amazon SES, enters the credentials and the sender address, saves and sends a test email. Most event emails go out right away, and the daily checks run at 2 AM UTC.",
        links: [{ label: "Email settings", href: "/admin/settings?tab=email" }],
      },
      {
        question: "Which jobs run automatically?",
        answer:
          "Daily jobs, in UTC: session cleanup (1 AM), notifications (2 AM), automation rules and trial checks (3 AM), data retention (4 AM), LDAP sync (5 AM), cache cleanup (6 AM), report emails (7 AM), access expiry (7:30 AM), Intune sync (8 AM) and overdue reminders (9 AM). If you host the app yourself outside Vercel, your own scheduler must call the /api/cron endpoints with the CRON_SECRET as a Bearer token.",
      },
    ],
  },
  {
    title: "Integrations",
    description: "External service connections",
    adminOnly: true,
    items: [
      {
        question: "How do I connect Microsoft Intune?",
        answer:
          "Only a super admin can do this, so on the hosted service it is the platform operator. In Azure, create an app registration with the Graph application permission DeviceManagementManagedDevices.Read.All, grant admin consent and create a client secret. Then enter Tenant ID, Client ID and Client Secret under Admin Settings > Intune, click Test Connection and then Sync Now.",
        links: [
          { label: "Intune settings", href: "/admin/settings?tab=intune" },
        ],
      },
      {
        question: "What happens during an Intune sync?",
        answer:
          "The sync reads all managed devices and matches them to assets by Intune device ID or serial number. It updates matches and creates the rest as new assets with an INT- tag prefix. Missing manufacturers, models and categories are created automatically.",
      },
      {
        question: "How do I set up LDAP or Active Directory sync?",
        answer:
          "Only a super admin can do this, so on the hosted service it is the platform operator. Under Admin Settings > LDAP, enter the server URL, port, bind credentials, search base and attribute mapping. Test the connection before you save, and enable sync to import users on a schedule.",
        links: [{ label: "LDAP settings", href: "/admin/settings?tab=ldap" }],
      },
      {
        question: "How do webhooks work?",
        answer:
          "Add webhooks under Admin Settings > Webhooks and choose events such as asset created, asset assigned, licence expiring (once per licence and expiry date, 30 days ahead) or Intune sync completed. Payloads are signed with HMAC-SHA256, and failed deliveries are retried with growing delays. Enter the final endpoint URL: redirects are not followed, so a URL that redirects fails every delivery.",
        links: [
          { label: "Webhook settings", href: "/admin/settings?tab=webhooks" },
        ],
      },
    ],
  },
];
