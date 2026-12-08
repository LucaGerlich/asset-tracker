// Plain record so callers and tests can pass partial environments (Next's
// ProcessEnv augmentation makes NODE_ENV mandatory).
export type EnvRecord = Readonly<Record<string, string | undefined>>;
