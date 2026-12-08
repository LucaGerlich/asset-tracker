import type { LegalLinks as LegalLinkTargets } from "@/lib/legal-links";

interface LegalLinksProps {
  links: LegalLinkTargets | null;
  /** Sentence start, e.g. "By registering, you agree to our". */
  lead?: string;
}

/** Terms and privacy links; renders nothing when no marketing site is configured. */
export function LegalLinks({ links, lead }: LegalLinksProps) {
  if (!links) return null;
  return (
    <p className="text-muted-foreground text-center text-xs">
      {lead ? `${lead} ` : null}
      <a href={links.terms} className="text-primary hover:underline">
        Terms
      </a>{" "}
      {lead ? "and" : "·"}{" "}
      <a href={links.privacy} className="text-primary hover:underline">
        Privacy Policy
      </a>
      {lead ? "." : null}
    </p>
  );
}
