import type { HelpSection } from "./help-types";

export const dailySections: HelpSection[] = [
  {
    title: "Getting Started",
    description: "Basics of using Asset Tracker",
    items: [
      {
        question: "What is Asset Tracker?",
        answer:
          "Asset Tracker is an IT asset management app for hardware, software licences, accessories, consumables and components. You can use the hosted service or run it yourself. The source code is available under a source-available licence. Billing, plans and limits apply only to the hosted service.",
      },
      {
        question: "What should I do first after logging in?",
        answer:
          "Start on the Dashboard for an overview. Then open the sidebar entries you need, such as Assets or Reservations. Which entries you see depends on your permissions.",
        links: [{ label: "Dashboard", href: "/dashboard" }],
      },
      {
        question: "What should an admin set up first?",
        adminOnly: true,
        answer:
          "Create your categories, models and locations in the sidebar, then add your users. Open Admin Settings to set up roles, labels and depreciation. Create your first asset with Quick Create > New Asset in the sidebar, or bring existing data in on the Import page.",
        links: [
          { label: "Admin Settings", href: "/admin/settings" },
          { label: "Import", href: "/import" },
        ],
      },
      {
        question: "What's the difference between admin and regular users?",
        answer:
          "Admins can manage everything in their organization. Other users see the assets assigned to them, the assets they requested and the available assets. They can request and reserve items and open support tickets. An admin can give them more rights with roles.",
      },
      {
        question: "How do I customize my dashboard?",
        answer:
          "Click Add Widget on the dashboard and pick from Custom Widgets. You can drag widgets to reorder them and remove the ones you don't need. Widgets include Assets by Status, Recent Activity, Upcoming Maintenance, Expiring Licences, Asset Map, My Assets, My Requests and My Tickets. Some widgets are only for admins or depend on your plan, and Upcoming Maintenance needs the right to edit assets.",
        links: [{ label: "Dashboard", href: "/dashboard" }],
      },
    ],
  },
  {
    title: "Assets",
    description: "Managing hardware and equipment",
    items: [
      {
        question: "How do I create an asset?",
        permission: "asset:create",
        answer:
          "Use Quick Create > New Asset in the sidebar. With the right to create assets you can also click Add New on the Assets page. Enter the name, asset tag and serial number, then add category, manufacturer, model, location and purchase details as needed. Asset Templates can pre-fill common setups.",
        links: [
          { label: "New Asset", href: "/assets/create" },
          { label: "Assets", href: "/assets" },
        ],
      },
      {
        question: "What happens when an asset changes status or holder?",
        answer:
          "With the right to edit assets, Update Status on the asset page changes the status; an optional comment is kept in the asset history. If your organization has a status workflow, every status change must follow it, also from the edit form, for several assets at once and through the API. Check-out, check-in, transfer and approved requests set the status themselves and are not restricted by the workflow. Transferring an asset checks it in and checks it out to the new user or location in one step, so it is refused for the same reasons as a check-out, such as a deactivated user or a retired asset, and when the target already holds it. Deleting an asset puts the components checked out to it back into stock.",
        links: [{ label: "Assets", href: "/assets" }],
      },
      {
        question: "How do I filter the asset list and save a view?",
        answer:
          "On Assets, use the search box and the filters for Status, category, location, manufacturer, model and assignment. Clear filters resets them. To keep a view on a wide screen, open Saved views, choose Save current filters, enter a Filter name and click Save. You can set a view as your default, and saved views are private.",
        links: [{ label: "Assets", href: "/assets" }],
      },
      {
        question: "What is the Asset Health Score?",
        answer:
          "The health score rates an asset from 0 to 100 using four equal parts: age, warranty, maintenance and depreciation. 80 or more is excellent, 60 or more is good, 40 or more is fair, 20 or more is poor, and below 20 is critical. A factor with missing data counts as neutral.",
      },
      {
        question: "How does depreciation work?",
        answer:
          "Depreciation belongs to an asset category. Admin Settings > Depreciation lists your asset categories, and an admin can give each one a method (straight-line, double declining balance or sum-of-years), a useful life of 1 to 50 years and a salvage value in percent of the price. An asset depreciates from its purchase date, or from the day it was entered when it has none, and reaches the salvage value at the end of the useful life. Assets without a price, or in a category without settings, keep their purchase price as their current value.",
        links: [
          {
            label: "Depreciation settings",
            href: "/admin/settings?tab=depreciation",
            adminOnly: true,
          },
        ],
      },
      {
        question: "How do custom fields work?",
        answer:
          "Admins define extra fields under Admin Settings > Custom Fields for assets, accessories, consumables, licences and components. They appear on the create and edit forms, on the detail page and in Advanced Search. A required field has to be filled in before the item can be saved in these forms, also when you edit an older item that has no value yet. Imports, procurement receipts, Intune sync and API requests that send no custom fields still create items; fill the fields in at the next edit.",
        links: [
          {
            label: "Custom fields",
            href: "/admin/settings?tab=custom-fields",
            adminOnly: true,
          },
        ],
      },
      {
        question: "How do I use QR codes and labels?",
        answer:
          "On the Assets page, open a row's menu and choose QR Code to view and download the code. The QR Scanner page reads a code with your camera and offers View Details. With the right to edit assets you can also use Print Label in the row menu. With the right to edit or delete assets you can also tick several rows on a wide screen and use Bulk Edit, which includes Print Labels and Download QR Sheet. Admins design label templates under Admin Settings > Labels.",
        links: [
          { label: "QR Scanner", href: "/scanner" },
          {
            label: "Label templates",
            href: "/admin/settings?tab=labels",
            adminOnly: true,
          },
        ],
      },
      {
        question: "How do I import data from a CSV file?",
        permission: "import:execute",
        answer:
          "Open Import and choose an Entity Type: Assets, Accessories, Consumables, Licences, Users or Locations. Click Download Template to get a header row with all field names. Drop your CSV file, check Map Columns and click Import. For accessories, consumables and licences you choose the manufacturer, supplier, category and other references the items get where the file has no column or an empty cell for them. Numbers and dates may be written in German or ISO form (1.299,99 and 31.12.2025, or 1299.99 and 2025-12-31). A value that can be read two ways, such as 1.299 or 03/04/2025, stops the import unless the rest of its column settles it. Assets need a name, tag and serial number, and one bad row does not stop the others.",
        links: [{ label: "Import", href: "/import" }],
      },
      {
        question: "How do I schedule maintenance?",
        permission: "asset:edit",
        answer:
          "Open Maintenance and click Create Schedule. Choose the Asset, a Title, a Frequency and the Next Due Date. Assigned To is optional. Click Mark Complete when the work is done, and the next due date moves forward. A reminder email goes out when a task is due within 7 days. An overdue task is reported to the assigned person, or to the admins when nobody is assigned, and then once a week until it is completed.",
        links: [{ label: "Maintenance", href: "/maintenance" }],
      },
      {
        question: "How do audit campaigns work?",
        permission: "audit_campaign:view",
        answer:
          "An audit campaign checks that assets are where you expect them. Admins, or roles with the right to create and edit campaigns, click Create Campaign on the Audits page and then Activate. Scanning needs the scan right. During Start Scan, scan each asset's QR code or type its tag and click Mark Found. An item that is somewhere else or gone can be marked as Moved, with the location where you found it, or as Missing. Then click Finish. Complete closes the campaign: items nobody scanned are marked as missing, and a completed campaign no longer changes. The campaign page shows the progress and the result of each item.",
        links: [{ label: "Audits", href: "/audits" }],
      },
    ],
  },
  {
    title: "Inventory",
    description: "Accessories, consumables, components, and licences",
    items: [
      {
        question:
          "What's the difference between assets, accessories, consumables, and components?",
        answer:
          "Assets are tracked one by one with a serial number, such as laptops and monitors. Accessories are items assigned to users, such as headsets and keyboards. Consumables are counted by quantity and get used up, such as toner. Components are parts that go into assets, such as RAM and SSDs. Licences track software keys and expiry dates.",
      },
      {
        question: "How do stock alerts work?",
        answer:
          "Set a minimum quantity on a consumable. When the stock is at or below it, admins get an email, repeated weekly while the stock stays low. This is on by default, and each person can switch off Low stock in their notification settings. Components show a Low Stock badge on their detail page but send no email.",
        links: [
          { label: "Consumables", href: "/consumables" },
          {
            label: "Components",
            href: "/components",
            permission: "component:view",
          },
        ],
      },
      {
        question: "How do I manage software licences?",
        answer:
          "A licence holds the key and the expiry date. Admins and roles with licence rights create one with Quick Create > New Licence. To assign it, open Users, open the person and click Assign under Licences. This needs the right to view users and to assign licences. The Expiring Licences dashboard widget lists licences that expire within 90 days, and email reminders start 30 days before expiry.",
        links: [{ label: "Licences", href: "/licences" }],
      },
      {
        question: "Who can create, edit and delete items?",
        answer:
          "The buttons for assets, accessories, licences and consumables follow your role: each one shows when you hold the matching right. Assigning an asset or an accessory directly and transferring an asset are for admins. People who are deactivated are not offered for anything new.",
      },
      {
        question: "How do I check out a kit?",
        permission: "kit:checkout",
        answer:
          "Open the kit, click Check out and pick a person. The whole kit is handed out or nothing: if an asset, a licence seat or component stock is missing, the message says what. Assets are picked from the available ones in each category, and components go into the first asset of the kit, so a kit with components needs an asset category.",
        links: [{ label: "Kits", href: "/kits" }],
      },
    ],
  },
  {
    title: "Requests & Reservations",
    description: "Requesting, approving, returning and buying items",
    items: [
      {
        question: "How do I request an item?",
        answer:
          "Click Request on an asset page, or in the list of assets, accessories, consumables or licences. The button appears only for items that can be requested, not for admins, and only if an admin lets you request items. Add a quantity, dates and notes where the form offers them (dates cannot lie in the past), then click Submit Request. View My Requests shows the status.",
        links: [
          {
            label: "My requests",
            href: "/reservations",
            permission: "reservation:view",
          },
        ],
      },
      {
        question: "How are requests approved?",
        answer:
          "Admins and roles with the approval right, such as Asset Manager, review requests on the Approvals page and click Approve or Reject, with optional notes. Approving an item request assigns the item right away: a licence takes a free seat, and a consumable is taken from stock. It also needs the right to hand out that kind of item. Only an admin can approve or reject their own request. You are notified of the decision.",
        links: [
          {
            label: "Approvals",
            href: "/approvals",
            permission: "reservation:approve",
          },
        ],
      },
      {
        question: "How do I return an item?",
        answer:
          "For an item you received through an approved request, choose Return Asset, Return Accessory or Return Licence in My Item Requests on the Reservations page. Assets can also be returned from the asset page. The request shows as return pending until an approver clicks Confirm Collection, and the item stays with you until then. An asset, accessory or licence assigned to you without a request can be returned from its own page in the same way. Once the end date of an approved request has passed, it shows as Overdue and you get one reminder; you can still return the item. Consumables are used up and are not returned, and a reservation has nothing to return.",
        links: [
          {
            label: "Reservations",
            href: "/reservations",
            permission: "reservation:view",
          },
        ],
      },
      {
        question: "How do I reserve an asset?",
        permission: "reservation:create",
        answer:
          "Open the asset and click Request Reservation in the Reservations section. Enter Start Date, End Date and optional Notes, then click Submit Request. Both days are part of the booking, so start and end can be the same day, and neither can lie in the past. An approval blocks the dates, but the asset is handed over with a normal check-out. Assets marked as not requestable, and retired, lost or broken assets, cannot be reserved. The button shows only if you may request items. You can cancel your reservation on the asset page or in My Item Requests. If someone else cancels it, you are notified, and approvers hear when you cancel an approved one.",
        links: [{ label: "Assets", href: "/assets" }],
      },
      {
        question: "What is the booking calendar?",
        permission: "reservation:view",
        answer:
          "The Reservations page shows asset reservations in a month view. Each entry shows the asset tag and who booked it. A green dot means approved and an amber dot means pending. Admins and roles with the approval right see all reservations in the organization, and everyone else sees their own. The calendar is for viewing only: create reservations on the asset page.",
        links: [{ label: "Reservations", href: "/reservations" }],
      },
      {
        question: "How do purchase requests work?",
        permission: "procurement:view",
        answer:
          "Open Procurement and click New Request. Fill in a title and at least one line item (description and notes are optional), then click Submit for Approval. An admin, or a role with the approve permission, clicks Approve or Reject. You cannot approve your own request unless you are an admin. After approval, someone who manages orders clicks Generate Purchase Order, which creates one order per supplier with its lines. Record Receipt on an order logs the delivery and creates assets with the Available status for asset lines. The request shows Received once all its orders are complete. An order created before lines were linked to orders may show no line items if it could not be matched; add its delivered items to the inventory by hand. On the hosted service this needs procurement in your plan.",
        links: [
          { label: "Procurement", href: "/procurement" },
          {
            label: "New Request",
            href: "/procurement/create",
            permission: "procurement:create",
          },
        ],
      },
    ],
  },
  {
    title: "Support Tickets",
    description: "Asking for help inside your organization",
    items: [
      {
        question: "How do I create a ticket?",
        answer:
          "Open My Tickets from the navigation or the user menu and click New Ticket. Enter a Title, a Description and a Priority, then click Create Ticket. Your organization's admins are notified. Open one of your tickets to read updates and use Add Comment.",
        links: [{ label: "My Tickets", href: "/user/tickets" }],
      },
      {
        question: "How do admins handle tickets?",
        adminOnly: true,
        answer:
          "The Ticket Management board, under Administration, shows tickets as New, In Progress, Completed and Cancelled. Open a ticket to set Status and Priority, choose Assign To and add comments. The creator is notified when the status changes, and the assignee when a ticket is assigned.",
        links: [{ label: "Ticket Management", href: "/admin/tickets" }],
      },
    ],
  },
  {
    title: "Reports & Analytics",
    description: "Data insights and exports",
    items: [
      {
        question: "What reports are available?",
        permission: "report:view",
        answer:
          "The Reports page has the tabs Overview, Utilization, Trends, Breakdown, Warranty, Depreciation, Advanced and TCO. Advanced and TCO depend on your plan on the hosted service.",
        links: [{ label: "Reports", href: "/reports" }],
      },
      {
        question: "What is TCO (Total Cost of Ownership)?",
        answer:
          "TCO adds up purchase prices and actual maintenance costs by category, plus licence purchase prices for the whole fleet. It shows what equipment really costs beyond the sticker price.",
      },
      {
        question: "How do I export data?",
        permission: "report:export",
        answer:
          "The Reports page has CSV, Excel and PDF buttons for assets. Other data can be downloaded from /api/export with entity set to assets, users, licences, accessories, consumables or depreciation, and format set to csv or xlsx. You need the right to view that data as well as to export reports. To take everything at once, an admin uses Export everything under Admin, GDPR Management.",
        links: [{ label: "Reports", href: "/reports" }],
      },
    ],
  },
];
