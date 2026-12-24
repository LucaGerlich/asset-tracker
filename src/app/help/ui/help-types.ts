import type { Permission } from "@/lib/rbac";

/** Who sees an entry. Admins see everything. */
export interface HelpVisibility {
  adminOnly?: boolean;
  permission?: Permission;
}

export interface HelpLink extends HelpVisibility {
  label: string;
  href: string;
}

export interface HelpItem extends HelpVisibility {
  question: string;
  answer: string;
  links?: HelpLink[];
}

export interface HelpSection extends HelpVisibility {
  title: string;
  description: string;
  items: HelpItem[];
}
