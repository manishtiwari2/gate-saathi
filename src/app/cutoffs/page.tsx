import type { Metadata } from "next";
import { db } from "@/lib/db";
import { DEFAULT_BRANCH } from "@/lib/branches";
import { Kicker } from "@/components/ui";
import { CutoffTable, type CutoffRow } from "./CutoffTable";

// Built from the database; refresh hourly so new or re-seeded data shows up
// without a redeploy.
export const revalidate = 3600;

export const metadata: Metadata = {
  title: "GATE CS Cutoff Marks: Previous Years by Category",
  description: "Historical GATE CS & IT qualifying cutoff marks by year and category.",
};

export default async function CutoffsPage() {
  const cutoffs = await db.cutoff.findMany({
    where: { branchCode: DEFAULT_BRANCH.code },
    orderBy: { year: "desc" },
  });

  const rows: CutoffRow[] = cutoffs.map((c) => ({
    year: c.year,
    branchCode: c.branchCode.toUpperCase(),
    branchName: c.branchName,
    generalCutoff: c.generalCutoff,
    obCutoff: c.obcCutoff,
    scCutoff: c.scCutoff,
    stCutoff: c.stCutoff,
    totalApplicants: c.totalApplicants,
    totalQualified: c.totalQualified,
    qualifyingRate: c.qualifyingRate,
  }));

  return (
    <div className="mx-auto max-w-5xl px-4 py-16 sm:px-6">
      <div className="max-w-2xl">
        <Kicker>Cutoffs</Kicker>
        <h1 className="mt-3 font-display text-5xl">GATE CS Cutoff Marks</h1>
        <p className="mt-4 text-lg text-[var(--muted)]">
          Qualifying cutoff marks for GATE CS & IT in previous years, by category.
        </p>
      </div>
      <div className="mt-10">
        <CutoffTable rows={rows} />
      </div>
    </div>
  );
}
