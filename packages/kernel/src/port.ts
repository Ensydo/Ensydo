/**
 * The loaded kernel's `port` for the package's own TS (src/data, src/shell), which calls a few
 * ports itself: set by the runtime that loaded the WASM, looked up when first called. Imports
 * nothing, so those modules don't import the runtime (which imports them: kernel.ts `install`).
 */
type Port = <T>(module: string, name: string) => T;

let current: Port | undefined;

/** Called by each runtime (`runtime.ts`, `runtime-browser.ts`, `runtime-sw.ts`) once it has one. */
export function setPort(port: Port) {
  current = port;
}

/** `module`'s export `name`, a function, from the kernel: looked up at the first call. */
export function kernelFunction<F extends (...args: never[]) => unknown>(
  module: string,
  name: string,
) {
  let fn: F | undefined;
  return (...args: Parameters<F>): ReturnType<F> => {
    if (!current) throw new Error(`@ensydo/kernel: ${module} ${name} before a runtime loaded it`);
    fn ??= current<F>(module, name);
    return fn(...args) as ReturnType<F>;
  };
}
