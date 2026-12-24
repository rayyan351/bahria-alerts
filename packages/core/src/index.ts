export * from "./types.js";
export { diffItems, REMOVE_AFTER_MISSES } from "./diff.js";
export { observeAnnouncement, observeAssignment, observeLectureNote, observeQuiz } from "./observe.js";
export { planReminders, type ReminderCandidate, type ReminderDraft } from "./reminders.js";
export {
  attendanceChangeOf, diffAttendance, diffResults, keyResults, splitAttendanceChange,
  type AttendanceChange, type AttendanceSnapshot, type PersonalEvent, type ResultSnapshot,
} from "./personal.js";
export {
  currentCgpa, diffGpa, formatGpa,
  type SemesterSummary,
} from "./exams.js";
export {
  diffSeating, isScheduled, paperDay, paperIsOver, papersFromTables, paperSeat, paperStartsAt, paperTime,
  type ExamPaper, type SeatingSnapshot, type SeatingState, type SeatingTableLike,
} from "./seating.js";
export { activityKey, diffCommunity, type CommunityActivity } from "./community.js";
export {
  ABOUT_QUESTIONS, ATTENDANCE_BANDS, LIKERT, PRESET_INFO, SURVEY_PRESETS,
  asksAboutMe, attendanceBand, courseKey, presetAnswer, questionKey, questionRole, resolveSurvey, surveyCourseName,
  type AboutKey, type CourseAnswerSet, type QuestionRole, type AboutMe, type AnswerSource, type AttendanceBand, type LikertLabel, type ResolvedLine, type ResolvedSurvey,
  type SurveyAnswerSet, type SurveyContext, type SurveyFormShape, type SurveyPreset, type SurveyPrefs, type Unanswerable,
} from "./surveys.js";
export { formatDeadline, formatTimeLeft } from "./format.js";
export { describeEvent, type AlertGlyph, type AlertLine, type AlertTone, type DescribableEvent, type DescribeOptions } from "./describe.js";
export {
  CRUNCH_EVERY_MS, CRUNCH_WINDOW_MS, ENROLLMENT_PATTERN, nextPersonalCheckAt, normaliseEnrollment, personalDue, pickFallbackCarrier, planAccountRuns,
  type AccountRun, type AccountStatus, type PlanAccount,
} from "./accounts.js";
export {
  ATTENDANCE_MIN_PERCENT, attendanceOutlook, formatHours, scheduleFromCredits, scheduleFromSlots, SEMESTER_WEEKS, slotsForCourse,
  type AttendanceOutlook, type AttendanceState, type CourseSchedule, type TimetableSlot,
} from "./attendance.js";
export {
  AFTER_CLASS_CHECK_MS, markEventOf, markFor, nextAfterClassCheck, nextClassDay, pktDay, sittingsOn,
  type ClassSlot, type MarkEvent, type MarkState, type Sitting, type SittingMark,
} from "./today.js";
export {
  classmatesToRead, pickScouts, WATCH_AFTER_END_MS, WATCH_FROM_START_MS, WATCH_MIN_GAP_MS, watchGroups,
  type WatchGroup, type WatchSlot, type WatchStudent,
} from "./watch.js";
