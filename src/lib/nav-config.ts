import {
  LayoutDashboard,
  Users,
  User,
  UsersRound,
  Boxes,
  Puzzle,
  ClipboardList,
  Factory,
  Truck,
  MapPin,
  BadgeCheck,
  Layers,
  FolderOpen,
  FolderCog,
  FolderKey,
  Tags,
  CircleDot,
  Ticket,
  FileJson,
  ClipboardCheck,
  QrCode,
  Upload,
  Wrench,
  Settings,
  Zap,
  Shield,
  ShieldCheck,
  BarChart3,
  FileSearch,
  Cpu,
  Package,
  SearchCheck,
  Filter,
  CalendarDays,
  HelpCircle,
  Copy,
  ShoppingCart,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { Permission } from "@/lib/rbac";
import type { GatedFeature } from "@/lib/entitlements-shared";

export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  exact?: boolean;
  /** Visible to admins only. Without this and `permission`, everyone sees it. */
  adminOnly?: boolean;
  /** Visible to users holding this permission (and to admins). */
  permission?: Permission;
  /** Hidden for everyone, admins included, unless the organization has it. */
  feature?: GatedFeature;
}

export interface NavSection {
  title: string;
  collapsible?: boolean;
  items: NavItem[];
}

export const navSections: NavSection[] = [
  {
    title: "Overview",
    items: [
      {
        label: "Dashboard",
        href: "/dashboard",
        icon: LayoutDashboard,
        exact: true,
      },
      { label: "Users", href: "/user", icon: Users, adminOnly: true },
      { label: "Assets", href: "/assets", icon: Boxes },
      { label: "Accessories", href: "/accessories", icon: Puzzle },
    ],
  },
  {
    title: "Inventory",
    items: [
      { label: "Consumables", href: "/consumables", icon: ClipboardList },
      {
        label: "Components",
        href: "/components",
        icon: Cpu,
        permission: "component:view",
      },
      { label: "Licences", href: "/licences", icon: BadgeCheck },
      {
        label: "Manufacturers",
        href: "/manufacturers",
        icon: Factory,
        adminOnly: true,
      },
      {
        label: "Suppliers",
        href: "/suppliers",
        icon: Truck,
        adminOnly: true,
      },
      {
        label: "Locations",
        href: "/locations",
        icon: MapPin,
        adminOnly: true,
      },
    ],
  },
  {
    title: "Categories",
    collapsible: true,
    items: [
      {
        label: "Asset Categories",
        href: "/assetCategories",
        icon: Layers,
        adminOnly: true,
      },
      {
        label: "Accessory Categories",
        href: "/accessoryCategories",
        icon: FolderOpen,
        adminOnly: true,
      },
      {
        label: "Consumable Categories",
        href: "/consumableCategories",
        icon: FolderCog,
        adminOnly: true,
      },
      {
        label: "Component Categories",
        href: "/componentCategories",
        icon: Cpu,
        adminOnly: true,
      },
      {
        label: "Licence Categories",
        href: "/licenceCategories",
        icon: FolderKey,
        adminOnly: true,
      },
      { label: "Models", href: "/models", icon: Tags, adminOnly: true },
      {
        label: "Status Types",
        href: "/statusTypes",
        icon: CircleDot,
        adminOnly: true,
      },
    ],
  },
  {
    title: "Tools",
    items: [
      { label: "Advanced Search", href: "/search", icon: Filter },
      { label: "My Tickets", href: "/user/tickets", icon: Ticket },
      {
        label: "Maintenance",
        href: "/maintenance",
        icon: Wrench,
        permission: "asset:edit",
      },
      { label: "Kits", href: "/kits", icon: Package, permission: "kit:view" },
      {
        label: "Audits",
        href: "/audits",
        icon: SearchCheck,
        permission: "audit_campaign:view",
      },
      {
        label: "Reservations",
        href: "/reservations",
        icon: CalendarDays,
        permission: "reservation:view",
      },
      {
        label: "Approvals",
        href: "/approvals",
        icon: ClipboardCheck,
        permission: "reservation:view",
      },
      {
        label: "Procurement",
        href: "/procurement",
        icon: ShoppingCart,
        permission: "procurement:view",
      },
      { label: "QR Scanner", href: "/scanner", icon: QrCode },
      {
        label: "Import",
        href: "/import",
        icon: Upload,
        permission: "import:execute",
      },
      {
        label: "Duplicates",
        href: "/duplicates",
        icon: Copy,
        adminOnly: true,
      },
      { label: "Help", href: "/help", icon: HelpCircle },
    ],
  },
  {
    title: "Administration",
    collapsible: true,
    items: [
      {
        label: "Reports",
        href: "/reports",
        icon: BarChart3,
        permission: "report:view",
      },
      {
        label: "Ticket Management",
        href: "/admin/tickets",
        icon: Ticket,
        adminOnly: true,
      },
      {
        label: "TCO Analysis",
        href: "/tco",
        icon: BarChart3,
        adminOnly: true,
        feature: "tco_dashboard",
      },
      {
        label: "Workflows",
        href: "/admin/workflows",
        icon: Zap,
        adminOnly: true,
      },
      { label: "API Docs", href: "/api-docs", icon: FileJson },
      {
        label: "Audit Logs",
        href: "/admin/audit-logs",
        icon: FileSearch,
        permission: "audit:view",
      },
      { label: "GDPR", href: "/admin/gdpr", icon: Shield, adminOnly: true },
      {
        label: "Compliance",
        href: "/admin/compliance",
        icon: ShieldCheck,
        adminOnly: true,
      },
      { label: "Team", href: "/admin/team", icon: UsersRound, adminOnly: true },
      {
        label: "Admin Settings",
        href: "/admin/settings",
        icon: Settings,
        adminOnly: true,
      },
    ],
  },
];

export const primaryNavItems: NavItem[] = [
  {
    label: "Dashboard",
    href: "/dashboard",
    icon: LayoutDashboard,
    exact: true,
  },
  { label: "Assets", href: "/assets", icon: Boxes },
  { label: "Users", href: "/user", icon: Users, adminOnly: true },
  { label: "Consumables", href: "/consumables", icon: Package },
];

export function isActivePath(pathname: string, href: string, exact = false) {
  if (exact) {
    return pathname === href;
  }
  // A person's own tickets live under /user but are not part of the user list.
  if (href === "/user" && isActivePath(pathname, "/user/tickets")) return false;
  return pathname === href || pathname.startsWith(`${href}/`);
}

export interface NavAccess {
  isAdmin: boolean;
  permissions: ReadonlySet<string>;
  /** Features of the viewer's organization. */
  features: ReadonlySet<GatedFeature>;
}

function isVisible(
  rule: {
    adminOnly?: boolean;
    permission?: Permission;
    feature?: GatedFeature;
  },
  access: NavAccess,
): boolean {
  // The feature check comes first: an admin of an organization without the
  // feature does not see its entry either.
  if (rule.feature && !access.features.has(rule.feature)) return false;
  if (access.isAdmin) return true;
  if (rule.adminOnly) return false;
  if (rule.permission) return access.permissions.has(rule.permission);
  return true;
}

export function filterNavItemsForUser(
  items: NavItem[],
  access: NavAccess,
): NavItem[] {
  return items.filter((item) => isVisible(item, access));
}

export function filterSectionsForUser(
  sections: NavSection[],
  access: NavAccess,
): NavSection[] {
  return sections.reduce<NavSection[]>((acc, section) => {
    const items = filterNavItemsForUser(section.items, access);
    if (items.length > 0) acc.push({ ...section, items });
    return acc;
  }, []);
}

export interface QuickCreateEntry {
  label: string;
  href: string;
  icon: LucideIcon;
  /** Permission to create the entity; without it the entry is admin-only. */
  permission?: Permission;
  /** Draws a separator above the entry. */
  separated?: boolean;
}

export const quickCreateEntries: QuickCreateEntry[] = [
  {
    label: "New Asset",
    href: "/assets/create",
    icon: Boxes,
    permission: "asset:create",
  },
  {
    label: "New Accessory",
    href: "/accessories/create",
    icon: Puzzle,
    permission: "accessory:create",
  },
  {
    label: "New Consumable",
    href: "/consumables/create",
    icon: ClipboardList,
    permission: "consumable:create",
  },
  {
    label: "New Licence",
    href: "/licences/create",
    icon: BadgeCheck,
    permission: "license:create",
  },
  {
    label: "New User",
    href: "/user/create",
    icon: User,
    permission: "user:create",
    separated: true,
  },
  { label: "New Location", href: "/locations/create", icon: MapPin },
];

export function filterQuickCreateForUser(
  entries: QuickCreateEntry[],
  access: NavAccess,
): QuickCreateEntry[] {
  return entries.filter(
    (entry) =>
      access.isAdmin ||
      (entry.permission !== undefined &&
        access.permissions.has(entry.permission)),
  );
}
