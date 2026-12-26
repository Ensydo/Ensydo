# Random runs with two versions of the apps

Three people with two devices each, on a real server: they edit, move, complete, share, leave and go offline at random; at the end nothing anyone wrote may be missing (`lost`). Test code for 3ogqgHkQ; this branch isn't meant to land.

A server on its own empty database, with `ENSYDO_PASSWORD_SIGNUP=open ENSYDO_EMAILS_VERIFIED=true ENSYDO_USER_DISCOVERY=on ENSYDO_FILES_DIR=<dir> ENSYDO_APP_URL=http://127.0.0.1:8880 PORT=8880`. Between runs: `delete from rate_limits`. Each tree needs `pnpm install` and `crates/ensydo-wasm/shim/build.sh`.

    BASE=http://127.0.0.1:8880 node --experimental-transform-types --import ./dev/random-mix/hook.mjs dev/random-mix/sim.ts <seed> 500 <versions>

- `nn,nn,nn` with `OLD=0`: only the apps of `NEWTREE` (a checkout; default: this one)
- `oo,oo,oo` with `OLDTREE=<checkout of v0.716.0>`: old apps, updated to `NEWTREE` at the end; `UPDATE=0`: never updated
- `WATCH='<regex>'`: logs where a text is on every device; `TRACES=<dir>`: where the trace goes; `SKEW=<ms>`: how far apart the clocks are (60000)

Runs aren't deterministic (real requests), so a seed is to be repeated.
