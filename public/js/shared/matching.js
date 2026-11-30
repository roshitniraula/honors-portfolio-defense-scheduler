/**
 * Pair each student with their advisor's response and work out who the
 * Honors Program is still waiting on.
 */
import { commonStarts, windowKeys } from './slots.js';
import { nameKey } from './validate.js';

const byName = (a, b) => a.name.localeCompare(b.name);

/** Keep only the newest submission for each email. */
export function latestByEmail(submissions) {
  const latest = new Map();
  for (const s of submissions) {
    if (!s?.email) continue;
    const prev = latest.get(s.email);
    if (!prev || String(s.updatedAt) >= String(prev.updatedAt)) latest.set(s.email, s);
  }
  return [...latest.values()];
}

/**
 * Status of each pair:
 *   ready       advisor found and they share at least one defense-length block
 *   no-overlap  advisor found but no shared block
 *   waiting     the advisor the student named hasn't responded
 */
export function buildModel(submissions, settings) {
  const inWindow = new Set(windowKeys(settings));
  const people = latestByEmail(submissions).map((s) => ({
    ...s,
    students: s.students ?? [],
    slotSet: new Set((s.slots ?? []).filter((k) => inWindow.has(k))),
  }));
  const students = people.filter((p) => p.role === 'student').sort(byName);
  const advisors = people.filter((p) => p.role === 'advisor');
  const advisorByEmail = new Map(advisors.map((a) => [a.email, a]));
  // Faculty only give an email, so show the name their students typed.
  for (const s of students) {
    const a = advisorByEmail.get(s.advisorEmail);
    if (a && !a.name && s.advisorName) a.name = s.advisorName;
  }
  for (const a of advisors) if (!a.name) a.name = a.email;
  advisors.sort(byName);

  // Fallback when a student mistypes their advisor's email: the advisor listed them.
  const listedBy = (student) =>
    advisors.find((a) =>
      a.students.some((x) => (x.email && x.email === student.email) || nameKey(x.name) === nameKey(student.name)),
    ) ?? null;

  const pairs = students.map((student) => {
    let advisor = advisorByEmail.get(student.advisorEmail) ?? null;
    let matchedBy = advisor ? 'email' : null;
    if (!advisor && (advisor = listedBy(student))) matchedBy = 'advisor-list';
    const starts = advisor ? commonStarts([student.slotSet, advisor.slotSet], settings) : [];
    const status = !advisor ? 'waiting' : starts.length ? 'ready' : 'no-overlap';
    return { id: student.email, student, advisor, matchedBy, starts, status };
  });

  const waitingAdvisors = new Map();
  for (const p of pairs) {
    if (p.status !== 'waiting') continue;
    const key = p.student.advisorEmail;
    if (!waitingAdvisors.has(key)) waitingAdvisors.set(key, { name: p.student.advisorName, email: key, students: [] });
    waitingAdvisors.get(key).students.push(p.student.name);
  }

  const studentEmails = new Set(students.map((s) => s.email));
  const studentNames = new Set(students.map((s) => nameKey(s.name)));
  const waitingStudents = advisors.flatMap((a) =>
    a.students
      .filter((x) => !(x.email && studentEmails.has(x.email)) && !studentNames.has(nameKey(x.name)))
      .map((x) => ({ name: x.name, email: x.email, advisorName: a.name })),
  );

  const count = (status) => pairs.filter((p) => p.status === status).length;
  return {
    students,
    advisors,
    pairs,
    waitingAdvisors: [...waitingAdvisors.values()],
    waitingStudents,
    counts: {
      students: students.length,
      advisors: advisors.length,
      ready: count('ready'),
      noOverlap: count('no-overlap'),
      waiting: count('waiting'),
    },
  };
}
