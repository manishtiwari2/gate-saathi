/**
 * Seeds the database from collected reference data under data/.
 * Only the papers in src/lib/branches.ts (GATE CS & IT) are loaded; rows for
 * any other branch left from older seeds are removed.
 * Idempotent: upserts branches, subjects, topics and questions (questions keep
 * their collected id, so users' attempts survive a reseed) and replaces papers
 * and cutoffs. Questions no longer in data/ are removed along with their
 * attempts. Answer keys are applied if data/pyq/answers.json exists.
 */
import { PrismaClient } from "@prisma/client";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { BRANCHES, BRANCH_CODES } from "../src/lib/branches";
import { gradeAnswer, PAPER_OPTIONS } from "../src/lib/grading";

// Load env from .env / .env.local for standalone runs (Prisma Client, unlike
// the CLI, does not read dotenv files on its own).
for (const f of [".env", ".env.local"]) {
  const p = join(process.cwd(), f);
  if (!existsSync(p)) continue;
  for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

// Seed over the direct (unpooled) connection when one is configured: the seed
// runs one long transaction, which a pooler in transaction mode can cut short.
const db = new PrismaClient(process.env.DIRECT_URL ? { datasourceUrl: process.env.DIRECT_URL } : undefined);
const DATA = join(process.cwd(), "data");

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

type Tx = Omit<PrismaClient, "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends">;

async function main() {
  console.log("Seeding from data/ …");
  // One transaction, so a failure part-way leaves the previous data in place.
  // A remote database (Supabase in US East, seeded from India) costs about a
  // second per query, so allow up to 30 minutes rather than failing at 5.
  await db.$transaction((tx) => seed(tx), { timeout: 30 * 60_000, maxWait: 60_000 });
  console.log("Seed complete.");
}

async function seed(db: Tx) {

  // ---- answers (optional) ----
  let answers: Record<string, string> = {};
  const answersPath = join(DATA, "pyq", "answers.json");
  if (existsSync(answersPath)) {
    const a = readJson<{ answers: Record<string, string> }>(answersPath);
    answers = a.answers ?? {};
    console.log(`  answer keys: ${Object.keys(answers).length}`);
  } else {
    console.log("  answer keys: none (run scripts/collect-answers.console.js to add)");
  }

  // ---- collected questions (de-duped by subject) ----
  const collected = (() => {
    const raw = readFileSync(join(DATA, "pyq", "questions-all-session.json"), "utf8");
    const parsed = JSON.parse(raw);
    return (typeof parsed === "string" ? JSON.parse(parsed) : parsed) as {
      all: Record<string, Array<Record<string, unknown>>>;
    };
  })();

  // Only the papers in BRANCHES (CS). The collected file holds other
  // branches too; they are skipped here and removed from the database below.
  const kept = Object.entries(collected.all).filter(([code]) => BRANCH_CODES.includes(code.toLowerCase()));

  // real per-branch counts from what we actually have
  const realCounts: Record<string, number> = {};
  for (const [code, qs] of kept) realCounts[code.toLowerCase()] = qs.length;

  // ---- reset tables that hold no user data ----
  await db.cutoff.deleteMany();
  await db.paper.deleteMany();

  // Drop questions that are no longer in the collected data (this also
  // removes rows from older seeds that used generated ids).
  const collectedIds = kept.flatMap(([, qs]) => qs).map((q) => q.id as string);
  await db.question.deleteMany({ where: { id: { notIn: collectedIds } } });

  // Remove branches no longer covered, with their subjects and topics. Their
  // questions (and attempts on them) were removed just above.
  await db.topic.deleteMany({ where: { subject: { branchCode: { notIn: BRANCH_CODES } } } });
  await db.subject.deleteMany({ where: { branchCode: { notIn: BRANCH_CODES } } });
  await db.branch.deleteMany({ where: { code: { notIn: BRANCH_CODES } } });

  // ---- branches ----
  const branchMeta = readJson<{ branches: Array<{ branchCode: string; branchName: string; displayName: string; yearMin: number; yearMax: number }> }>(
    join(DATA, "pyq", "branches.json"),
  ).branches;

  for (const b of BRANCHES) {
    const meta = branchMeta.find((m) => m.branchCode.toLowerCase() === b.code);
    const data = {
      name: b.name,
      displayName: b.displayName,
      icon: b.icon,
      questionCount: realCounts[b.code] ?? 0,
      yearMin: meta?.yearMin ?? null,
      yearMax: meta?.yearMax ?? null,
    };
    await db.branch.upsert({ where: { code: b.code }, update: data, create: { code: b.code, ...data } });
  }
  console.log(`  branches: ${BRANCHES.length}`);

  // ---- subjects + topics ----
  const subjectIdByKey = new Map<string, string>(); // `${code}::${subjectName}` -> id
  const topicIdByKey = new Map<string, string>(); // `${subjectId}::${topicName}` -> id

  for (const b of BRANCHES) {
    const path = join(DATA, "pyq", `subjects-${b.code.toUpperCase()}.json`);
    if (!existsSync(path)) continue;
    const subs = readJson<{ subjects: Array<{ subjectName: string; displayName: string; displayOrder: number; topics: Array<{ topicName: string; displayName: string }> }> }>(path).subjects;
    for (const s of subs) {
      if (!s.subjectName) continue;
      const subjectData = { displayName: s.displayName || s.subjectName, displayOrder: s.displayOrder ?? 0 };
      const subject = await db.subject.upsert({
        where: { branchCode_name: { branchCode: b.code, name: s.subjectName } },
        update: subjectData,
        create: { branchCode: b.code, name: s.subjectName, ...subjectData },
      });
      subjectIdByKey.set(`${b.code}::${s.subjectName}`, subject.id);
      for (const t of s.topics ?? []) {
        if (!t.topicName) continue;
        const key = `${subject.id}::${t.topicName}`;
        if (topicIdByKey.has(key)) continue;
        const topic = await db.topic.upsert({
          where: { subjectId_name: { subjectId: subject.id, name: t.topicName } },
          update: {},
          create: { subjectId: subject.id, name: t.topicName },
        });
        topicIdByKey.set(key, topic.id);
      }
    }
  }
  console.log(`  subjects: ${subjectIdByKey.size}, topics: ${topicIdByKey.size}`);

  // ---- questions ----
  let qCount = 0;
  let verified = 0;
  for (const [codeRaw, qs] of kept) {
    const code = codeRaw.toLowerCase();
    for (const q of qs) {
      const subjectName = (q.subjectName as string) ?? "General";
      const topicName = (q.topicName as string) || null;
      const subjectId = subjectIdByKey.get(`${code}::${subjectName}`) ?? null;
      const topicId = topicName && subjectId ? topicIdByKey.get(`${subjectId}::${topicName}`) ?? null : null;
      const id = q.id as string;
      const correct = answers[id] ?? null;
      if (correct) verified++;
      const data = {
          sourceId: (q.questionId as string) ?? null,
          branchCode: code,
          subjectId,
          topicId,
          subjectName,
          topicName,
          year: (q.year as number) ?? null,
          session: q.session != null ? String(q.session) : null,
          questionNumber: q.questionNumber != null ? String(q.questionNumber) : null,
          questionType: (q.questionType as string) ?? "MCQ",
          marks: (q.marks as number) ?? 1,
          difficulty: (q.difficulty as string) ?? "medium",
          questionText: (q.questionText as string) ?? "",
          questionHtml: (q.questionHtml as string) ?? null,
          options: JSON.stringify(q.options ?? []),
          correctAnswer: correct,
          answerVerified: Boolean(correct),
      };
      await db.question.upsert({ where: { id }, update: data, create: { id, ...data } });
      qCount++;
    }
  }
  console.log(`  questions: ${qCount} (${verified} with a verified answer key)`);

  // ---- papers ----
  let paperCount = 0;
  for (const b of BRANCHES) {
    const path = join(DATA, "papers", `papers-${b.code.toUpperCase()}.json`);
    if (!existsSync(path)) continue;
    const data = readJson<{ papers?: Array<{ id: string; title: string; description?: string; totalQuestions?: number; totalMarks?: number; difficultyDistribution?: unknown; subjectBreakdown?: unknown }> }>(path);
    const rows = (data.papers ?? []).map((p) => ({
      id: p.id,
      branchCode: b.code,
      title: p.title,
      description: p.description ?? null,
      totalQuestions: p.totalQuestions ?? 0,
      totalMarks: p.totalMarks ?? 0,
      meta: JSON.stringify({ difficultyDistribution: p.difficultyDistribution ?? null, subjectBreakdown: p.subjectBreakdown ?? null }),
    }));
    await db.paper.createMany({ data: rows });
    paperCount += rows.length;
  }
  console.log(`  papers: ${paperCount}`);

  // ---- cutoffs ----
  const cutoffs = readJson<{ cutoffs: Array<{ year: number; branchCode: string; branchName: string; generalCutoff?: number; obCutoff?: number; scCutoff?: number; stCutoff?: number; totalApplicants?: number; totalQualified?: number; qualifyingRate?: number; maxMarks?: number }> }>(
    join(DATA, "misc", "cutoffs.json"),
  ).cutoffs;
  // The feed has multiple rows per branch/year (one per category), each
  // carrying different non-null fields. Merge them into one record.
  type CutoffAcc = {
    year: number;
    branchCode: string;
    branchName: string;
    generalCutoff: number | null;
    obcCutoff: number | null;
    scCutoff: number | null;
    stCutoff: number | null;
    totalApplicants: number | null;
    totalQualified: number | null;
    qualifyingRate: number | null;
    maxMarks: number | null;
  };
  const merged = new Map<string, CutoffAcc>();
  const pick = <T>(a: T | null | undefined, b: T | null | undefined): T | null => (a ?? b ?? null);
  for (const c of cutoffs) {
    const code = c.branchCode.toLowerCase();
    if (!BRANCH_CODES.includes(code)) continue;
    const key = `${c.year}::${code}`;
    const prev = merged.get(key);
    merged.set(key, {
      year: c.year,
      branchCode: code,
      branchName: c.branchName,
      generalCutoff: pick(prev?.generalCutoff, c.generalCutoff),
      obcCutoff: pick(prev?.obcCutoff, c.obCutoff),
      scCutoff: pick(prev?.scCutoff, c.scCutoff),
      stCutoff: pick(prev?.stCutoff, c.stCutoff),
      totalApplicants: pick(prev?.totalApplicants, c.totalApplicants),
      totalQualified: pick(prev?.totalQualified, c.totalQualified),
      qualifyingRate: pick(prev?.qualifyingRate, c.qualifyingRate),
      maxMarks: pick(prev?.maxMarks, c.maxMarks),
    });
  }
  await db.cutoff.createMany({ data: [...merged.values()] });
  const seenCutoff = merged;
  console.log(`  cutoffs: ${seenCutoff.size}`);

  // ---- official GATE papers (scripts/official-papers/build.py) ----
  await seedOfficialPapers(db);

  // ---- published library resources (from the owner-run collector) ----
  const manifestPath = join(DATA, "misc", "library-manifest.json");
  if (existsSync(manifestPath)) {
    const manifest = readJson<{ resources: Array<{ id: string; name: string; mime?: string; size?: number; branch?: string; access_tier?: string; status: string }> }>(manifestPath);
    const okFiles = manifest.resources.filter((r) => r.status === "ok");

    // Owner for published library files (a system account).
    const libraryUser = await db.user.upsert({
      where: { email: "library@gate-saathi.local" },
      update: {},
      create: { email: "library@gate-saathi.local", displayName: "GATE Saathi Library", username: "library" },
    });

    // Normalize a few branch codes from the source to ours.
    const branchMap: Record<string, string> = { cse: "cs", ece: "ec" };
    const libDir = join(process.cwd(), "storage", "library");

    await db.userFile.deleteMany({ where: { userId: libraryUser.id } });
    let added = 0;
    for (const r of okFiles) {
      const safeName = r.name.replace(/[^\w.\-() ]+/g, "_").replace(/ /g, "-");
      // Stored relative to the project root so it resolves wherever the app runs.
      const storagePath = `storage/library/${safeName}`;
      if (!existsSync(join(libDir, safeName))) continue; // only seed files actually present on disk
      await db.userFile.create({
        data: {
          id: r.id,
          userId: libraryUser.id,
          name: r.name,
          originalFilename: r.name,
          mimeType: r.mime ?? "application/pdf",
          fileSize: r.size ?? 0,
          storagePath,
          visibility: "published",
          accessTier: r.access_tier ?? "free",
          branch: r.branch ? branchMap[r.branch] ?? r.branch : null,
        },
      });
      added++;
    }
    console.log(`  library resources: ${added} published`);
  } else {
    console.log("  library resources: none (run scripts/collect-resources.console.js)");
  }
}


/**
 * Official papers from data/papers/official/<branch>.json. A paper counts as
 * keyed only if data/papers/official/keys/<id>.csv exists and passes the
 * checks (65 questions, 100 marks, every key gradeable); so adding a key
 * later is: drop in the CSV, re-run the seed.
 */
async function seedOfficialPapers(db: Tx) {
  const manifestPath = join(DATA, "papers", "official", "cs.json");
  if (!existsSync(manifestPath)) {
    console.log("  official papers: none (run scripts/official-papers/build.py)");
    return;
  }
  type Entry = {
    id: string; branch: string; year: number; set: string | null; institute: string | null;
    note: string | null; pdf: string; pages: number; numbering: string; source: string;
  };
  const { papers } = readJson<{ papers: Entry[] }>(manifestPath);
  let keyed = 0;
  for (const p of papers) {
    const rows = readKey(join(DATA, "papers", "official", "keys", `${p.id}.csv`));
    const problem = rows ? checkKey(rows) : "no key file";
    if (rows && problem) console.warn(`  ! ${p.id}: answer key ignored (${problem})`);
    const keyStatus = rows && !problem ? "official" : "none";
    const data = {
      branchCode: p.branch, year: p.year, setLabel: p.set, institute: p.institute, note: p.note,
      pdfPath: p.pdf, pages: p.pages, numbering: p.numbering, keyStatus, source: p.source,
    };
    await db.officialPaper.upsert({ where: { id: p.id }, update: data, create: { id: p.id, ...data } });
    await db.officialQuestion.deleteMany({ where: { paperId: p.id } });
    if (keyStatus === "official") {
      await db.officialQuestion.createMany({ data: rows!.map((r) => ({ paperId: p.id, ...r })) });
      keyed++;
    }
  }
  console.log(`  official papers: ${papers.length} (${keyed} with an official answer key)`);
}

type KeyRow = { section: string; number: number; type: string; key: string; marks: number };

function readKey(path: string): KeyRow[] | null {
  if (!existsSync(path)) return null;
  const [header, ...lines] = readFileSync(path, "utf8").split(/\r?\n/).filter((l) => l.trim());
  if (header.trim() !== "section,number,type,key,marks") return null;
  return lines.map((l) => {
    const [section, number, type, key, marks] = l.split(",").map((c) => c.trim());
    return { section, number: Number(number), type, key, marks: Number(marks) };
  });
}

function checkKey(rows: KeyRow[]): string | null {
  const ga = rows.filter((r) => r.section === "GA").length;
  const cs = rows.filter((r) => r.section === "CS").length;
  const marks = rows.reduce((a, r) => a + r.marks, 0);
  if (ga !== 10 || cs !== 55 || marks !== 100) return `GA=${ga} CS=${cs} marks=${marks}, expected 10/55/100`;
  if (new Set(rows.map((r) => `${r.section}-${r.number}`)).size !== 65) return "duplicate question numbers";
  const bad = rows.find(
    (r) => !["MCQ", "MSQ", "NAT"].includes(r.type) ||
      gradeAnswer({ questionType: r.type, options: PAPER_OPTIONS, correctAnswer: r.key }, "A") === null,
  );
  return bad ? `unreadable key for ${bad.section}-${bad.number}: "${bad.key}"` : null;
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
