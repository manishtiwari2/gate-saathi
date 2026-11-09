import type { Metadata } from "next";
import { permanentRedirect } from "next/navigation";
import Link from "next/link";
import { db } from "@/lib/db";
import { getBranch, BRANCH_CODES, DEFAULT_BRANCH } from "@/lib/branches";
import { Kicker } from "@/components/ui";
import { SubjectPicker } from "@/components/pyq/SubjectPicker";

export function generateStaticParams() {
  return BRANCH_CODES.map((branch) => ({ branch }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ branch: string }>;
}): Promise<Metadata> {
  const { branch } = await params;
  const b = getBranch(branch);
  if (!b) return { title: "GATE CS PYQs" };
  return {
    title: `GATE ${b.code.toUpperCase()} PYQs: ${b.displayName} Previous Year Questions`,
    description: `Free previous-year GATE ${b.code.toUpperCase()} questions, organized by subject and topic. Filter by year and practise.`,
  };
}

export default async function BranchPyqPage({
  params,
  searchParams,
}: {
  params: Promise<{ branch: string }>;
  searchParams: Promise<{ subject?: string }>;
}) {
  const { branch } = await params;
  const { subject } = await searchParams;
  const b = getBranch(branch);
  // Old links to other branches (/pyqs/ee, ...) land on the CS questions.
  if (!b) permanentRedirect(`/pyqs/${DEFAULT_BRANCH.code}`);

  const subjects = await db.subject.findMany({
    where: { branchCode: b.code },
    orderBy: { displayOrder: "asc" },
    include: { _count: { select: { questions: true, topics: true } } },
  });

  const subjectItems = subjects
    .filter((s) => s._count.questions > 0)
    .map((s) => ({
      subjectName: s.name,
      displayName: s.displayName,
      questionCount: s._count.questions,
      topicCount: s._count.topics,
    }));

  return (
    <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6">
      <header>
        <Kicker>GATE {b.code.toUpperCase()} · Previous-year questions</Kicker>
        <h1 className="mt-2 font-display text-4xl">{b.displayName} PYQs</h1>
        <p className="mt-3 max-w-2xl text-[var(--muted)]">
          Real GATE questions by subject and topic. Free to browse and practise, no account needed. Sign in
          to record your graded attempts.
        </p>
        {b.note && <p className="mt-3 max-w-2xl text-sm text-[var(--muted)]">{b.note}</p>}
      </header>

      <Link
        href="/papers"
        className="mt-8 block rounded-[var(--radius-card)] border border-[var(--accent)] bg-[var(--accent-subtle)] p-5 hover:bg-[var(--background-alt)]"
      >
        <p className="font-semibold">The official GATE CS papers, 2007–2026 →</p>
        <p className="mt-1 text-sm text-[var(--muted)]">
          Solve the real question papers as published, check answers against the official key, or take a
          timed 3-hour mock with GATE marking.
        </p>
      </Link>

      <div className="mt-10">
        {subjectItems.length === 0 ? (
          <p className="text-[var(--muted)]">No questions available yet.</p>
        ) : (
          <SubjectPicker branchCode={b.code} subjects={subjectItems} initialSubject={subject} />
        )}
      </div>
    </div>
  );
}
