/** Stylesheets the preload injects, bundled as text (scripts/build.ts) */
declare module '*.css' {
  const css: string;
  export default css;
}
