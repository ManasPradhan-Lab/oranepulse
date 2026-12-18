// Password rule (auth note): at least 10 characters, with a number and a symbol.
export function passwordProblem(p: string): string | null {
  if (p.length < 10) return "Use at least 10 characters.";
  if (!/\d/.test(p)) return "Add a number.";
  if (!/[^A-Za-z0-9]/.test(p)) return "Add a symbol.";
  return null;
}
