// A clock that's off by CLOCK_OFF ms, for the CLI (`node --import`), as a computer's can be.
const off = Number(process.env.CLOCK_OFF);
const Real = Date;
globalThis.Date = class extends Real {
  constructor(...args) {
    if (args.length) super(...args);
    else super(Real.now() + off);
  }
  static now = () => Real.now() + off;
};
