import { Bell, BookOpen, Building2, CalendarDays, ChartNoAxesColumnIncreasing, ClipboardCheck, ClipboardList, FileText, LayoutDashboard, Library, UserRound, Users } from 'lucide-react';

export const adminGroups = [
  ['Workspace', [['Overview', '', LayoutDashboard], ['Users', 'users', Users, true], ['Organizations', 'organizations', Building2, true]]],
  ['Learning', [['Courses and Batches', 'courses', BookOpen], ['Course content', 'content', Library],
    ['Tests & quizzes', 'tests', ClipboardList], ['Assignments', 'assignments', FileText]]],
  ['Operations', [['Notifications', 'notifications', Bell], ['Lectures & attendance', 'lectures', ClipboardCheck], ['Lecture calendar', 'calendar', CalendarDays]]],
  ['Reports', [['Batch progress', 'batch-progress', ChartNoAxesColumnIncreasing], ['Student progress', 'student-progress', UserRound]]],
];

export const adminHref = tab => '/app/admin' + (tab ? '?tab=' + tab : '');
