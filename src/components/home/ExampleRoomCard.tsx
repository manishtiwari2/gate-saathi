import { Badge } from "@/components/ui";

/** Decorative hero illustration: an example study room. Static, labelled as an example. */
export function ExampleRoomCard() {
  const members = [
    { initials: "AA", name: "Arjun", color: "bg-[var(--accent)]", status: "Algorithms", time: "2h 14m", online: true },
    { initials: "PR", name: "Priya", color: "bg-[var(--success)]", status: "OS Concepts", time: "1h 45m", online: true },
    { initials: "RO", name: "Rohan", color: "bg-[var(--muted)]", status: "On a break", time: "—", online: false },
  ];

  return (
    <figure
      aria-label="Example study room: friends studying together with a focus timer and room chat"
      className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--background)] p-6 shadow-sm"
    >
      {/* Header */}
      <div className="flex items-start justify-between">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-semibold">GATE CS 2027 Squad</span>
            <Badge>Private</Badge>
          </div>
          <p className="mt-1 text-sm text-[var(--muted)]">Room key: <span className="font-mono text-[var(--accent)]">AMBER-7</span></p>
        </div>
        {/* Online indicator */}
        <div className="flex items-center gap-1.5 rounded-full bg-[var(--success)]/10 px-3 py-1 text-xs font-semibold text-[var(--success)]">
          <span className="presence-dot inline-block h-2 w-2 rounded-full bg-[var(--success)]" />
          3 online
        </div>
      </div>

      {/* Members */}
      <ul className="mt-4 space-y-2">
        {members.map((m) => (
          <li
            key={m.initials}
            className="flex items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--background-alt)] px-4 py-2.5"
          >
            <span
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${m.color}`}
            >
              {m.initials}
            </span>
            <span className="flex-1 text-sm font-medium">{m.name}</span>
            <span className="text-xs text-[var(--muted)]">
              {m.online ? `📖 ${m.status}` : `☕ ${m.status}`}
            </span>
            <span className="font-mono text-xs text-[var(--muted)]">{m.time}</span>
          </li>
        ))}
      </ul>

      {/* Timer */}
      <div className="mt-4 rounded-xl border border-[var(--accent)] bg-[var(--accent-subtle)] px-4 py-3 text-center">
        <p className="text-xs font-semibold uppercase tracking-widest text-[var(--accent)]">Your focus session</p>
        <p className="mt-1 font-display text-3xl text-[var(--accent)]">1:23:47</p>
      </div>

      {/* Chat snippet */}
      <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--background-alt)] p-4">
        <p className="mb-2 text-xs uppercase tracking-wide text-[var(--muted)]">Room chat</p>
        <div className="space-y-1.5 text-sm">
          <p><span className="font-semibold">Priya</span> <span className="text-[var(--muted)]">Stuck on DBMS normalization — A→BC, B→D, C→E. Is it 2NF?</span></p>
          <p><span className="font-semibold">Rohan</span> <span className="text-[var(--muted)]">A is the key, no partial dep → 2NF. But B→D is transitive, so not 3NF.</span></p>
        </div>
      </div>

      <figcaption className="mt-3 text-center text-xs text-[var(--muted-light)]">
        Illustration only — names, messages and room key are examples.
      </figcaption>
    </figure>
  );
}
