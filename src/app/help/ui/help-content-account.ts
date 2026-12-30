import type { HelpSection } from "./help-types";

export function getAccountSections(userId: string): HelpSection[] {
  const settingsLink = { label: "Settings", href: `/user/${userId}/settings` };

  return [
    {
      title: "Your Account",
      description: "Notifications, report emails and sign-in security",
      items: [
        {
          question: "What notifications will I get, and when?",
          answer:
            "Changes such as an asset being assigned to you, a decision on your request or reservation, and ticket updates are sent right after the action. Licence expiry, maintenance due and overdue check-out reminders are checked once a day. Admins also hear about new requests, new tickets, low stock and expiring warranties. The bell at the top right shows your newest notifications, where you can mark them as read or dismiss them.",
        },
        {
          question: "How do I change email notifications?",
          answer:
            "Open the user menu, choose Settings and find the Notifications card. You can switch Asset assignment, Asset unassignment, Licence expiry, Maintenance due and Low stock on or off. They are all on by default. A switched-off type does not appear under the bell either.",
          links: [settingsLink],
        },
        {
          question: "Can I get reports by email?",
          answer:
            "Yes. In your Settings, use Report Subscriptions to choose Summary, Depreciation, Warranty or Total Cost of Ownership, daily, weekly or monthly. The email links to the Reports page and has no attachment.",
          links: [settingsLink],
        },
        {
          question: "How do I turn on two-factor sign-in?",
          answer:
            "This is for accounts that sign in with a password, including a directory (LDAP) password. In Settings, find Two-Factor Authentication, click Enable MFA and enter your password. Scan the QR code with an authenticator app, click Continue, enter the Verification Code and click Verify & Enable. Save the backup codes, because they are shown only once and each works once. You are asked for a code when you sign in with your password, and can choose Use a backup code instead.",
          links: [settingsLink],
        },
        {
          question: "How do I see where I am signed in?",
          answer:
            "Your Settings page has an Active Sessions card. Use Revoke to end one session, or Revoke all other sessions. A revoked session stops working at once.",
          links: [settingsLink],
        },
      ],
    },
    {
      title: "Plans & Access",
      description: "Plans and limits on the hosted service",
      items: [
        {
          question: 'What does "is not available for your organization" mean?',
          answer:
            "On the hosted service, some features depend on your plan: API keys, procurement, SCIM provisioning, advanced reports, the TCO dashboard, custom fields and workflow automation. A feature outside your plan shows this message or cannot be changed. Ask an admin about your plan. Self-hosted installations include every feature.",
          links: [
            {
              label: "Billing",
              href: "/admin/settings?tab=billing",
              adminOnly: true,
            },
          ],
        },
        {
          question: "What happens when we reach a limit?",
          answer:
            "A plan on the hosted service can limit the number of assets and active users. Once a limit is reached, adding another one fails with a message about the limit, and your existing data stays. Self-hosted installations have no such limits.",
        },
        {
          question: "What do read-only and locked mean?",
          answer:
            "These apply to suspended organizations on the hosted service. In read-only mode you can view data, but saving fails. A suspended organization is read-only for 14 days and is then locked. A locked organization only shows the Organization Suspended page, and admins can manage billing and download all data from there.",
        },
        {
          question: "How do we export all our data?",
          adminOnly: true,
          answer:
            "Open Admin, GDPR Management, Data Export and find Export everything. Show downloads lists a ZIP with all records as JSON files and the uploaded files in parts of about 100 MB. Licence keys are included; passwords and access keys are not. Admins can do this even when the organization is read-only or locked; if it is locked, the same card is on the Organization Suspended page. A download that breaks off can simply be started again.",
          links: [{ label: "GDPR", href: "/admin/gdpr", adminOnly: true }],
        },
      ],
    },
  ];
}
