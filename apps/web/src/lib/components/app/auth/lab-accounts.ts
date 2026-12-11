/**
 * A lab's test accounts (`pnpm lab <name> --accounts kai,mara`, dev/lab.ts): `<name>@example.test`
 * with the e2e server's password. Imported only dynamically, behind `import.meta.env.
 * VITE_LAB_ACCOUNTS` (LoginScreen, StartScreen), so other builds don't carry any of it.
 */
export const LAB_ACCOUNTS: string[] = import.meta.env.VITE_LAB_ACCOUNTS
  ? import.meta.env.VITE_LAB_ACCOUNTS.split(',').filter(Boolean)
  : [];
export const LAB_PASSWORD = 'e2e-password-123';
export const labEmail = (name: string) => `${name}@example.test`;
/** `?as=<name>` on a lab's link: that account, signed in without a tap */
export function labAccountInUrl(): string | null {
  const as = new URL(location.href).searchParams.get('as');
  return as && LAB_ACCOUNTS.includes(as) ? as : null;
}
