import type { Lesson } from './types';

/**
 * How far a learner got in a lesson, from the finished activity ids the lesson store keeps (on this
 * computer: the desktop app's own storage, or the browser's).
 */
export interface LessonProgress {
  done: number;
  total: number;
  /** Every activity finished. */
  complete: boolean;
  /** The first activity not finished yet (the last one when the lesson is complete). */
  nextActivityIndex: number;
}

export function getLessonProgress(lesson: Lesson, completedActivities: Record<string, true>): LessonProgress {
  const total = lesson.activities.length;
  const done = lesson.activities.filter((activity) => completedActivities[activity.id]).length;
  const firstOpen = lesson.activities.findIndex((activity) => !completedActivities[activity.id]);
  return {
    done,
    total,
    complete: total > 0 && done === total,
    nextActivityIndex: firstOpen === -1 ? Math.max(0, total - 1) : firstOpen,
  };
}
