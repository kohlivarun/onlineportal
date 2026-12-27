import RunningBatchDetails from './admin-running-batches';
import { useState } from 'react';
import { useResource } from './use-resource';
import { Header, State } from './ui';

import { classroomApi } from './classroom-api';
import AdminBatches from './admin-batches';
import CurriculumAdmin from './curriculum-admin';
import { LectureConsole, LearnerAttendance } from './lectures';
import LearnerCalendar, { LearnerNotifications } from './engagement';
import AssignedClassroom from './assigned-classroom';
import StudentDashboard from './student-dashboard';
import BatchProgressPage from './batch-progress';
import RevisionNotebook from './revision-notebook';
import LearnerAssessments from './learner-assessments';
import { OrganizationConsole, OrganizationSettings } from './organization-console';
import Workspace from './workspace';
import AdminProgress from './admin-progress';
import { AdminDashboard, AdminLectureCalendar, AdminNotifications, AdminUsers } from './admin-workspace';

const request = (path, options) => classroomApi('auth/' + path, options);

const titles = {
  login: 'Sign in', register: 'Create your account', verify: 'Finish setting up your account',
  reset: 'Reset your password', confirm: 'Choose a new password',
  'staff-code': 'Enter your authenticator code',
};

const oauthErrors = {
  invalid: 'Sign-in could not be completed. Start again from this page.',
  unlinked: 'This identity could not be matched to a Classroom account. Use your existing sign-in method or contact support.',
  unavailable: 'The sign-in service is temporarily unavailable.',
};

function getSignInLink() {
  const hash = new URLSearchParams(location.hash.slice(1));
  const query = new URLSearchParams(location.search);
  const signup = hash.get('signup');
  const reset = hash.get('reset');
  if (signup || reset) history.replaceState(null, '', '/sign-in');
  const requested = query.get('mode');
  return {
    token: signup || reset,
    mode: signup ? 'verify' : reset ? 'confirm' : ['register', 'reset', 'staff-code'].includes(requested) ? requested : 'login',
    error: oauthErrors[query.get('auth')] || '',
  };
}

function SignIn() {
  const [link] = useState(getSignInLink);
  const [message, setMessage] = useState('');
  const [error, setError] = useState(link.error);
  const [pending, setPending] = useState(false);
  const options = useResource(signal => request('options', { signal }));
  const mode = options.data?.local === false && link.mode !== 'staff-code' ? 'login' : link.mode;
  const email = ['login', 'register', 'reset'].includes(mode);
  const password = ['login', 'verify', 'confirm'].includes(mode);
  const sendsMail = ['register', 'reset'].includes(mode);

  async function submit(event) {
    event.preventDefault();
    setPending(true);
    setError('');
    const body = Object.fromEntries(new FormData(event.currentTarget));
    if (!body.otp) delete body.otp;
    if (link.token) body.token = link.token;
    try {
      const account = await request(mode === 'confirm' ? 'reset/confirm' : mode, { method: 'POST', body });
      if (mode === 'login' || mode === 'verify' || mode === 'staff-code') {
        location.assign(account.role === 'STUDENT' ? '/app/dashboard' : account.role === 'ORG_ADMIN' ? '/app/organizations' : '/app/admin');
      }
      else if (mode === 'confirm') location.assign('/sign-in');
      else setMessage('Check your inbox for an email from Classroom if the address is eligible.');
    } catch (failure) {
      setError(failure.message);
    } finally {
      setPending(false);
    }
  }

  return <>
    <Header title={mode === 'login' ? 'Welcome back' : titles[mode]}
      subtitle={mode === 'login' ? 'Sign in to continue learning.' : undefined} />
    {message && <p role="status">{message}</p>}
    {error && <p className="error-text" role="alert">{error}</p>}
    {mode !== 'staff-code' && (options.pending || options.error) && <State resource={options}>{() => null}</State>}
    {mode === 'login' && (options.data?.oneauth || options.data?.google) && <div className="classroom-provider-options">
      {options.data.oneauth && <form method="post" action="/api/v1/auth/oauth/oneauth">
        <button className="button classroom-provider classroom-provider-cb"><span aria-hidden="true">CB</span> Continue with Coding Blocks</button>
      </form>}
      {options.data.google && <form method="post" action="/api/v1/auth/oauth/google">
        <button className="button classroom-provider classroom-provider-google"><span aria-hidden="true">G</span> Continue with Google</button>
      </form>}
      {options.data.google && options.data.oneauth && !options.data.local &&
        <p className="classroom-sign-in-note">First time using Google here? Sign in with Coding Blocks, then link Google in Account settings.</p>}
    </div>}
    {!message && (mode === 'staff-code' || options.data?.local) && <form className="stack classroom-email-form" onSubmit={submit}>
      {email && <label>Email<input name="email" type="email" autoComplete="username" maxLength="254" required /></label>}
      {mode === 'verify' && <label>Name<input name="displayName" autoComplete="name" maxLength="100" required /></label>}
      {password && <label>Password<input name="password" type="password" maxLength="128"
        minLength={mode === 'login' ? undefined : 12} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required /></label>}
      {mode === 'login' && <details>
        <summary>Staff sign-in</summary>
        <label>Authenticator code<input name="otp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength="6" /></label>
      </details>}
      {mode === 'staff-code' && <label>Authenticator code<input name="otp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength="6" required /></label>}
      {sendsMail && options.data && !options.data.email && <p>Account email is temporarily unavailable.</p>}
      <button className="button primary align-start" disabled={pending || (sendsMail && !options.data?.email)}>
        {sendsMail ? 'Send email' : titles[mode]}
      </button>
    </form>}
    {mode === 'login' ? options.data?.local && <div className="classroom-account-links">
      <a href="/sign-in?mode=register">Create an account</a>
      <a href="/sign-in?mode=reset">Forgot your password?</a>
    </div> : <p><a href="/sign-in">Back to sign-in</a></p>}
  </>;
}

function Account({ user, onProfileSaved }) {
  const sessions = useResource(signal => request('sessions', { signal }));
  const options = useResource(signal => request('options', { signal }));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  async function update(event, path, method) {
    event.preventDefault();
    setPending(true);
    setError('');
    setStatus('');
    const body = Object.fromEntries(new FormData(event.currentTarget));
    try {
      await request(path, { method, body });
      if (path === 'password') location.assign('/sign-in');
      else { onProfileSaved(body.displayName.trim()); setStatus('Profile saved.'); }
    } catch (failure) {
      setError(failure.message);
    } finally {
      setPending(false);
    }
  }
  async function endSession(id, current) {
    setPending(true);
    setError('');
    try {
      if (id) await request('sessions/' + id, { method: 'DELETE' });
      else await request('logout', { method: 'POST' });
      if (current || !id) location.assign('/sign-in');
      else sessions.reload();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setPending(false);
    }
  }
  return <>
    <div className="account-banner">
      <Header title={user.displayName} subtitle={user.email} action={<a className="button secondary" href="/app/classroom">Open my courses</a>} />
    </div>
    <div className="workspace-account-grid">
      <section className="panel account-panel" aria-labelledby="profile-title">
        <h2 id="profile-title">Profile</h2>
        {error && <p className="error-text" role="alert">{error}</p>}
        {status && <p role="status">{status}</p>}
        <form className="stack" onSubmit={event => update(event, 'me', 'PATCH')}>
          <label>Name<input name="displayName" required maxLength="100" defaultValue={user.displayName} /></label>
          <button className="button secondary align-start" disabled={pending}>Save profile</button>
        </form>
        {user.canChangePassword && <details className="subsection">
          <summary>Change password</summary>
          <form className="stack" onSubmit={event => update(event, 'password', 'POST')}>
            <label>Current password<input name="currentPassword" type="password" autoComplete="current-password" maxLength="128" required /></label>
            <label>New password<input name="password" type="password" autoComplete="new-password" minLength="12" maxLength="128" required /></label>
            <button className="button secondary align-start" disabled={pending}>Change password</button>
          </form>
        </details>}
        {user.role === 'STUDENT' && options.data?.google && !user.identities.includes('GOOGLE') &&
          <form className="subsection" method="post" action="/api/v1/auth/oauth/google?link=google">
            <button className="button secondary">Link Google account</button>
          </form>}
      </section>
      <section className="panel account-panel" aria-labelledby="sessions-title">
        <h2 id="sessions-title">Sessions</h2>
        <State resource={sessions}>{rows => <ul className="notes session-list">{rows.map(session =>
          <li key={session.id}>
            <p>{session.current ? 'This session' : 'Session'} · {new Date(session.createdAt).toLocaleString()}</p>
            <button className="button secondary" disabled={pending} onClick={() => endSession(session.id, session.current)}>End session</button>
          </li>
        )}</ul>}</State>
        <button className="button secondary" disabled={pending} onClick={() => endSession()}>Sign out</button>
      </section>
    </div>
  </>;
}

function SignedInWorkspace({ path }) {
  const account = useResource(signal => request('me', { signal }));
  const [displayName, setDisplayName] = useState(null);
  const adminTab = path === '/app/admin' ? new URLSearchParams(location.search).get('tab') : null;
  return <State resource={account}>{profile => {
    const user = { ...profile, displayName: displayName ?? profile.displayName };
    const staff = ['ADMIN', 'SUPER_ADMIN'].includes(user.role);
    let adminPage = <AdminDashboard />;
    if (adminTab === 'courses' || adminTab === 'batches') adminPage = <AdminBatches />;
    else if (['content', 'tests', 'assignments'].includes(adminTab)) adminPage = <CurriculumAdmin key={adminTab} view={adminTab} />;
    else if (adminTab === 'batch-progress' || adminTab === 'student-progress') adminPage = <AdminProgress key={adminTab} student={adminTab === 'student-progress'} />;
    else if (adminTab === 'running-batch') adminPage = <RunningBatchDetails />;
    else if (adminTab === 'notifications') adminPage = <AdminNotifications />;
    else if (adminTab === 'lectures') adminPage = <LectureConsole master />;
    else if (adminTab === 'calendar') adminPage = <AdminLectureCalendar />;
    else if (adminTab === 'users' && user.role === 'SUPER_ADMIN') adminPage = <AdminUsers />;
    else if (adminTab === 'organizations' && user.role === 'SUPER_ADMIN') adminPage = <OrganizationSettings />;
    return <Workspace user={user} path={path}>
      {path === '/app/admin' && staff ? adminPage : path === '/app/organizations' ? <OrganizationConsole /> :
        path === '/app/dashboard' ? <StudentDashboard user={user} /> :
        path === '/app/batch-progress' ? <BatchProgressPage /> :
        path === '/app/revision' ? <RevisionNotebook /> :
        path === '/app/tests' || path === '/app/assignments' ? <LearnerAssessments kind={path === '/app/tests' ? 'tests' : 'assignments'} /> :
        path === '/app/classroom' ? <AssignedClassroom learnerId={user.id} displayName={user.displayName} /> : path === '/app/calendar' ? <LearnerCalendar /> :
        path === '/app/attendance' ? <LearnerAttendance /> : path === '/app/notifications' ? <LearnerNotifications /> :
        <Account user={user} onProfileSaved={setDisplayName} />}
    </Workspace>;
  }}</State>;
}

export default function IdentityApp({ path }) {
  if (path !== '/sign-in') return <SignedInWorkspace path={path} />;
  return <main className="workspace-sign-in">
    <section className="sign-in-intro" aria-label="About Classroom">
      <img className="sign-in-classroom-photo" src="/cb-brand/images/classroom-sign-in.jpg" width="1024" height="1280"
        alt="Students working together on laptops in a coding classroom" fetchPriority="high" />
      <div className="sign-in-intro-content">
        <p className="sign-in-intro-title">Back to building.</p>
        <p className="sign-in-intro-description">Pick up your lessons, practice problems, and projects in Classroom.</p>
      </div>
    </section>
    <section className="sign-in-form-panel" aria-label="Classroom sign-in">
      <div className="sign-in-form-body">
        <a href="/" className="classroom-sign-in-brand" aria-label="Coding Blocks Classroom home">
          <span className="classroom-sign-in-mark" aria-hidden="true">CB</span>
          <span>Coding Blocks<strong>Classroom</strong></span>
        </a>
        <SignIn />
        <p className="classroom-sign-in-note classroom-sign-in-support">Need help signing in? <a href="mailto:support@codingblocks.com">Contact support</a></p>
      </div>
    </section>
  </main>;
}
