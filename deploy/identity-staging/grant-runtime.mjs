import { Client } from 'pg';

const client = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
await client.connect();
try {
  const { rows } = await client.query('SELECT current_database() AS db, current_user AS role');
  if (rows[0].db !== 'classroom_stage' || rows[0].role !== 'classroom_stage_migrator') {
    throw new Error('Staging grants require the Classroom staging migrator.');
  }
  await client.query(`
    BEGIN;
    GRANT SELECT, INSERT, UPDATE ON "User", "Credential", "AuthIdentity", "StaffMfa" TO classroom_stage_app;
    GRANT SELECT, INSERT, DELETE ON "Session", "OAuthAttempt", "EmailSignup" TO classroom_stage_app;
    GRANT SELECT, INSERT ON "LoginActivity", "StaffProvisionEvent", "LegacyUserRef" TO classroom_stage_app;
    GRANT SELECT, INSERT, UPDATE ON "AccountToken" TO classroom_stage_app;
    GRANT SELECT, INSERT ON "Course", "Batch", "BatchModule", "BatchLesson"
      TO classroom_stage_app;
    GRANT UPDATE (slug) ON "Course" TO classroom_stage_app;
    GRANT UPDATE (name) ON "Batch" TO classroom_stage_app;
    GRANT SELECT, INSERT, UPDATE ON "CourseVersion", "Enrollment" TO classroom_stage_app;
    GRANT SELECT, INSERT, DELETE ON "CourseModule", "Lesson", "CourseResource" TO classroom_stage_app;
    GRANT SELECT, INSERT ON "LessonCompletion", "EnrollmentEvent" TO classroom_stage_app;
    GRANT SELECT, INSERT ON "Organization", "OrganizationEvent" TO classroom_stage_app;
    GRANT UPDATE (name) ON "Organization" TO classroom_stage_app;
    GRANT SELECT, INSERT, UPDATE ON "OrganizationMember", "OrganizationBatch", "OrganizationLessonRelease" TO classroom_stage_app;
    GRANT SELECT, INSERT, UPDATE ON "LessonStudy" TO classroom_stage_app;
    GRANT SELECT, INSERT ON "VideoWatchBucket" TO classroom_stage_app;
    GRANT SELECT, INSERT, UPDATE ON "BatchEvent", "AnnouncementRead" TO classroom_stage_app;
    GRANT SELECT, INSERT, UPDATE ON "Lecture", "LectureRoster" TO classroom_stage_app;
    GRANT SELECT, INSERT ON "LectureBatch", "LectureRosterLink", "LectureEvent" TO classroom_stage_app;
    GRANT SELECT, INSERT ON "AttendanceWorkbook" TO classroom_stage_app;
    GRANT SELECT, INSERT, UPDATE ON "AttendanceImport" TO classroom_stage_app;
    GRANT SELECT, INSERT ON "CourseVersionEvent" TO classroom_stage_app;
    COMMIT;
  `);
  console.log('Granted staging application access to Classroom tables.');
} finally {
  await client.end();
}
