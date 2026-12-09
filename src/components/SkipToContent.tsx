"use client";

export default function SkipToContent() {
  return (
    <a
      href="#main-content"
      className="focus-ring focus:bg-primary focus:text-primary-foreground focus:shadow-popover sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-md focus:px-4 focus:py-2 focus:text-sm focus:font-medium"
    >
      Skip to main content
    </a>
  );
}
