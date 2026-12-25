BEGIN;

DO $$ BEGIN
  IF current_database() <> 'classroom_review' OR inet_server_addr() IS NOT NULL THEN
    RAISE EXCEPTION 'Run the content projection only in the private local review database';
  END IF;
END $$;

WITH unique_documents AS (
  SELECT "contentId", min(markdown) AS markdown
  FROM snapshot_amoeba.documents
  WHERE nullif(btrim(markdown), '') IS NOT NULL
  GROUP BY "contentId"
  HAVING count(DISTINCT markdown) = 1
), updated AS (
  UPDATE public."Lesson" AS lesson SET description = document.markdown
  FROM public."LegacyLearningRef" AS ref
  JOIN unique_documents AS document ON document."contentId" = (ref.details ->> 'contentId')::bigint
  WHERE ref.source = 'amoeba.public.section_contents' AND ref.entity = 'LESSON'
    AND ref.details ->> 'sourceType' = 'document' AND lesson.id = ref."targetId"
    AND lesson.type = 'NOTES' AND lesson.description = ''
  RETURNING lesson.id
)
SELECT 'Classroom lesson entries with restored document bodies' AS result, count(*) FROM updated;

COMMIT;
