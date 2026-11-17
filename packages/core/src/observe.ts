import type { LmsAnnouncement, LmsAssignment, LmsLectureNote, LmsQuiz } from "@bahria-alerts/portal-client";
import type { ObservedItem } from "./types.js";

/*
 * Turns parsed LMS rows into ObservedItems. This is the privacy boundary:
 * anything under `personal` on the parsed row is dropped here, except `submitted`,
 * which is kept apart in `viewerSubmitted` and stored per student (item_status).
 */

const date = (iso: string | undefined | null) => (iso ? new Date(iso) : null);

export const observeAssignment = (a: LmsAssignment): ObservedItem => ({
  type: "assignment",
  key: a.key,
  title: a.title,
  matchHint: a.number || null,
  deadlineAt: date(a.deadline?.iso),
  data: {
    number: a.number,
    fileName: a.fileName,
    solutionFileName: a.solutionFileName,
    hasFile: a.hasFile,
    hasSolution: a.hasSolution,
    originalDeadline: a.originalDeadline?.iso ?? null,
    extension: a.extension,
  },
  viewerSubmitted: a.personal.submitted,
});

export const observeLectureNote = (n: LmsLectureNote): ObservedItem => ({
  type: "lecture",
  key: n.key,
  title: n.title,
  matchHint: n.week || null,
  deadlineAt: null,
  data: { week: n.week, fileNames: n.fileNames, fileCount: n.fileCount, videoLinks: n.videoLinks },
  viewerSubmitted: null,
});

export const observeQuiz = (q: LmsQuiz): ObservedItem => ({
  type: "quiz",
  key: q.key,
  title: q.title,
  matchHint: q.number || null,
  deadlineAt: null,
  data: { number: q.number, quizFileName: q.quizFileName, solutionFileName: q.solutionFileName, hasQuizFile: q.hasQuizFile, hasSolution: q.hasSolution },
  viewerSubmitted: null,
});

export const observeAnnouncement = (a: LmsAnnouncement): ObservedItem => ({
  type: "announcement",
  key: a.key,
  title: a.title,
  matchHint: null,
  deadlineAt: null,
  data: { body: a.body, postedAt: a.postedAt?.iso ?? null, postedRaw: a.postedRaw },
  viewerSubmitted: null,
});
