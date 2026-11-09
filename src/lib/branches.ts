/**
 * The GATE papers the platform covers. GATE Saathi focuses on one paper,
 * Computer Science and Information Technology (CS), so every page, the seed
 * and the APIs work from this list. To add a paper back, add it here and put
 * its data files in data/.
 */
export interface Branch {
  code: string;
  name: string;
  displayName: string;
  icon: string;
  /** Shown on the branch's pages, e.g. a change to the paper for GATE 2027. */
  note?: string;
}

export const BRANCHES: Branch[] = [
  { code: "cs", name: "Computer Science and Information Technology", displayName: "Computer Science & IT", icon: "💻" },
];

/** The paper the whole app is built around. */
export const DEFAULT_BRANCH = BRANCHES[0];

export const BRANCH_CODES = BRANCHES.map((b) => b.code);

export function getBranch(code: string): Branch | undefined {
  return BRANCHES.find((b) => b.code === code.toLowerCase());
}
