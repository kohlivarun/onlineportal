ALTER TABLE "Lesson"
  DROP CONSTRAINT "Lesson_video_duration_bounds",
  ADD CONSTRAINT "Lesson_duration_bounds" CHECK (
    "durationSeconds" IS NULL OR (
      "type" IN ('VIDEO', 'MCQ', 'CODING_QUESTION') AND "durationSeconds" BETWEEN 1 AND 28800
    )
  );
