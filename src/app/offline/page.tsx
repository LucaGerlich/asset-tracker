"use client";

export default function OfflinePage() {
  return (
    <div className="bg-background flex min-h-screen items-center justify-center p-4">
      <div className="space-y-4 text-center">
        <div className="text-6xl" aria-hidden="true">
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="64"
            height="64"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="text-muted-foreground mx-auto"
          >
            <path d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z" />
          </svg>
        </div>
        <h1 className="text-2xl font-semibold">You&apos;re Offline</h1>
        <p className="text-muted-foreground max-w-md">
          Asset Tracker requires an internet connection to work. Please check
          your connection and try again.
        </p>
        <button
          onClick={() => window.location.reload()}
          className="bg-primary text-primary-foreground hover:bg-primary/90 rounded-md px-4 py-2 transition-colors"
        >
          Try Again
        </button>
      </div>
    </div>
  );
}
