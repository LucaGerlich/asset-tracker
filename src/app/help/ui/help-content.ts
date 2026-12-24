import { getAccountSections } from "./help-content-account";
import { adminSections } from "./help-content-admin";
import { dailySections } from "./help-content-daily";
import { glossarySections } from "./help-content-glossary";
import type { HelpSection } from "./help-types";

export function getHelpSections(userId: string): HelpSection[] {
  return [
    ...dailySections,
    ...getAccountSections(userId),
    ...adminSections,
    ...glossarySections,
  ];
}
