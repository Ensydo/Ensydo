/** Runs `fn`, a builder that walks every task, named `name` for the hot-path guard */
export declare function coldPath<T>(name: string, fn: () => T): T;
/** Sets (or with null, removes) what's told of each `coldPath` before it runs */
export declare function guardColdPaths(fn: ((name: string) => void) | null): void;
