/**
 * Where Ensydo's code and releases live: GitHub. Everything that links to the repo or reads its
 * releases goes through here: the server's update check (`RELEASES_REPO`, /api/app/releases),
 * the web app's source and extension links, the site's links, docs and download page. The site
 * imports this file by path (apps/site/src/forge.ts; apps/site/Dockerfile copies it), so keep it
 * free of imports.
 */

/** The repo's web page on GitHub: source links, issues, the clone URL (`${REPO}.git`) and releases */
export const REPO = 'https://github.com/Ensydo/Ensydo';
