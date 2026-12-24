import type { HelpSection } from "./help-types";

export const glossarySections: HelpSection[] = [
  {
    title: "Keyboard Shortcuts",
    description: "Navigate faster with keyboard",
    items: [
      {
        question: "What keyboard shortcuts are available?",
        answer:
          "Press ? anywhere to see the shortcuts dialog. Available shortcuts: Ctrl/Cmd+K (focus search), g then d (go to Dashboard), g then a (go to Assets), g then u (go to Users), g then c (go to Consumables), Esc (close dialog).",
      },
    ],
  },
  {
    title: "Glossary",
    description: "Key terms and definitions",
    items: [
      {
        question: "Asset",
        answer:
          "A trackable physical item with a unique serial number and asset tag. Examples: laptops, monitors, servers, phones.",
      },
      {
        question: "Accessory",
        answer:
          "An item assigned to users but not individually serialized. Examples: keyboards, mice, headsets.",
      },
      {
        question: "Consumable",
        answer:
          "A quantity-tracked item that gets used up over time. Examples: toner cartridges, cables, batteries.",
      },
      {
        question: "Component",
        answer:
          "A part that goes into an asset. Tracked by quantity with check-in/check-out to specific assets. Examples: RAM modules, SSDs, power supplies.",
      },
      {
        question: "Kit",
        answer:
          "A predefined set of asset categories, accessories, licences and components, used for standard setups such as a 'New Employee Kit'.",
      },
      {
        question: "Depreciation",
        answer:
          "The decrease in an asset's value over time. Calculated using straight-line, declining balance, or sum-of-years methods based on purchase price, useful life, and salvage value.",
      },
      {
        question: "TCO (Total Cost of Ownership)",
        answer:
          "The complete cost of owning an asset including purchase price, maintenance costs, and associated licence costs.",
      },
      {
        question: "Health Score",
        answer:
          "A 0-100 composite score indicating an asset's overall condition based on age, warranty status, maintenance recency, and depreciation percentage.",
      },
      {
        question: "RBAC (Role-Based Access Control)",
        answer:
          "A permissions system where users are assigned roles, and each role has specific permissions (e.g., asset:view, asset:create). Users can have multiple roles.",
      },
      {
        question: "MDM (Mobile Device Management)",
        answer:
          "Software for managing mobile devices and computers in an organization. Asset Tracker integrates with Microsoft Intune to auto-import managed devices.",
      },
    ],
  },
];
