import {
  Award, Bell,
  ClipboardCheck, CodeXml, Download, FolderArchive, GraduationCap, Headphones,
  LogIn, MessagesSquare, MonitorPlay, NotebookPen, Play, Timer, Video,
} from 'lucide-react'
import { PortalLogin, SiteFooter, SiteHeader } from './home/chrome';
import { HomeHero, Mosaic } from './home/hero';
import { BookOpen, CalendarDays, Captions, ChartNoAxesCombined, CircleHelp, Smartphone, Trophy } from './home/icons';
import { LandingDashboard } from './home/dashboard';

const featureStrip = [
  { title: 'Video lectures', icon: Video, tone: 'orange' },
  { title: 'Doubts', icon: MessagesSquare, tone: 'pink' },
  { title: 'Assignments', icon: ClipboardCheck, tone: 'teal' },
  { title: 'Notes', icon: NotebookPen, tone: 'yellow' },
  { title: 'Live classes', icon: MonitorPlay, tone: 'blue' },
  { title: 'Certificates', icon: Award, tone: 'violet' },
]

const features = [
  { title: 'Lectures that remember you', text: 'Resume lessons at your own pace and revisit the parts you want to practise.', icon: Video, tone: 'orange', wide: true, detail: 'video' },
  { title: 'Doubts under every video', text: 'Post a question in the lesson so your teaching assistant can see exactly where you got stuck.', icon: MessagesSquare, tone: 'pink', detail: 'support' },
  { title: 'Assignments, auto-graded', text: 'Run coding exercises against test cases and use the results to improve your solution.', icon: ClipboardCheck, tone: 'teal', detail: 'assignments' },
  { title: 'Timestamped notes', text: 'Save a note while you watch and return to the relevant moment later.', icon: NotebookPen, tone: 'yellow', detail: 'notes' },
  { title: 'Live classes & webinars', text: 'Find course sessions and announcements in the classroom when your batch offers them.', icon: MonitorPlay, tone: 'blue', detail: 'live' },
  { title: 'Progress you can actually see', text: 'See completed lessons and the work you still have left in your course.', icon: ChartNoAxesCombined, tone: 'violet', wide: true, detail: 'progress' },
  { title: 'Slides, code, and notes', text: 'Find the materials your instructor shares in the course library.', icon: FolderArchive, tone: 'orange' },
  { title: 'Course certificates', text: 'View your certificate once you meet the requirements for an eligible course.', icon: Award, tone: 'teal' },
  { title: 'Mentor support', text: 'Ask for help and follow instructor updates where mentor support is available.', icon: Headphones, tone: 'blue', wide: true },
  { title: 'Practice on HackerBlocks', text: 'Open HackerBlocks for coding problems and hands-on practice.', icon: CodeXml, tone: 'pink' },
  { title: 'Made for your phone too', text: 'Check your progress or revisit a lesson while you’re away from your laptop.', icon: Smartphone, tone: 'yellow' },
]

const steps = [
  { title: 'Watch', text: 'Stream the lecture at your own pace.', icon: Video, tone: 'orange' },
  { title: 'Note', text: 'Save a note at the relevant moment.', icon: NotebookPen, tone: 'yellow' },
  { title: 'Ask', text: 'Post a doubt under the video.', icon: MessagesSquare, tone: 'pink' },
  { title: 'Solve', text: 'Submit the assignment and see the results.', icon: ClipboardCheck, tone: 'teal' },
  { title: 'Earn', text: 'Complete the requirements for your certificate.', icon: Award, tone: 'violet' },
]

const stats = [
  { value: '250K+', label: 'students trained', icon: GraduationCap, tone: 'yellow' },
  { value: '50K+', label: 'placements', icon: Trophy, tone: 'pink' },
  { value: '12+', label: 'years of teaching', icon: Timer, tone: 'teal' },
  { value: '4.6/5', label: 'Google Reviews', icon: Award, tone: 'blue' },
]

const mentors = [
  { name: 'Kartik Mathur', image: 'kartik-mathur', tone: 'orange' },
  { name: 'Monu Kumar', image: 'monu-kumar', tone: 'violet' },
  { name: 'Mosina Ashraf', image: 'mosina-ashraf', tone: 'teal' },
  { name: 'Abhishek Srivastava', image: 'abhishek-srivastava', tone: 'pink' },
]

const questions = [
  { title: 'How do I get into my course?', text: 'Course access is assigned by an administrator. Sign in with the account your administrator has enrolled.', icon: LogIn, tone: 'orange' },
  { title: 'How fast are doubts answered?', text: 'Response times depend on your course and teaching assistant availability. Replies appear in the lesson’s doubt thread.', icon: MessagesSquare, tone: 'violet' },
  { title: 'How are assignments graded?', text: 'Coding exercises use test cases. Check the results after submitting to see which tests passed.', icon: ClipboardCheck, tone: 'teal' },
  { title: 'Can I download lectures?', text: 'Lectures play in the classroom. If your instructor has shared downloadable slides, code, or notes, you can find them in the course library.', icon: Download, tone: 'pink' },
  { title: 'How long do I keep access?', text: 'Access depends on your enrolment. Check the course overview for your batch’s end date when one is listed.', icon: CalendarDays, tone: 'blue' },
  { title: 'When do I get my certificate?', text: 'Your certificate appears when you meet the completion requirements for an eligible course.', icon: Award, tone: 'yellow' },
]

function FeatureDetail({ type }) {
  switch (type) {
    case 'video':
      return <div className="landing-feature-detail landing-feature-tags">
        <span><Play aria-hidden="true" /> Resume</span><span><BookOpen aria-hidden="true" /> Chapters</span><span><Captions aria-hidden="true" /> Captions</span><span>Rewatch</span>
      </div>;
    case 'support':
      return <small className="landing-feature-detail tone-pink"><CircleHelp aria-hidden="true" /> Ask in the lesson</small>;
    case 'assignments':
      return <small className="landing-feature-detail tone-teal"><ClipboardCheck aria-hidden="true" /> Example: 8/10 passed</small>;
    case 'notes':
      return <small className="landing-feature-detail tone-yellow">21:03 · overflow when lo + hi</small>;
    case 'live':
      return <small className="landing-feature-detail tone-blue"><Bell aria-hidden="true" /> Check course announcements</small>;
    case 'progress':
      return <div className="landing-feature-detail landing-chart" aria-label="Illustration of a sample weekly learning chart">
        {[42, 68, 31, 72, 58, 72, 13].map((height, index) => <div key={index}>
          <i style={{ height }} /><small>{'MTWTFSS'[index]}</small>
        </div>)}
      </div>;
    default:
      return null;
  }
}

export default function Home() {
  return <>
    <a className="landing-skip" href="#main">Skip to content</a>
    <SiteHeader />
    <main id="main">
      <div>
        <HomeHero />
        <div className="landing-feature-strip">
          <div className="landing-container">
            <span>Inside your classroom</span>
            {featureStrip.map(({ title, icon: Icon, tone }) => <a key={title} className={'tone-' + tone} href="#features">
              <i><Icon aria-hidden="true" /></i>{title}
            </a>)}
          </div>
        </div>

        <LandingDashboard />

        <section id="features" className="landing-container landing-section" aria-labelledby="features-title">
          <h2 id="features-title" className="landing-title">Everything a course needs</h2>
          <div className="landing-bento">
            {features.map(({ title, text, icon: Icon, tone, wide, detail }) => <article key={title} className={'landing-feature-card' + (wide ? ' is-wide' : '')}>
              <span className={'landing-tint tone-' + tone}><Icon aria-hidden="true" /></span>
              <h3>{title}</h3>
              <p>{text}</p>
              <FeatureDetail type={detail} />
            </article>)}
          </div>
        </section>

        <section className="landing-container landing-section landing-lecture-flow" aria-labelledby="flow-title">
          <h2 id="flow-title" className="landing-title">How one lecture flows</h2>
          <ol>{steps.map(({ title, text, icon: Icon, tone }, index) => <li key={title} className={'tone-' + tone}>
            <div><span aria-hidden="true">0{index + 1}</span><i className="landing-tint"><Icon aria-hidden="true" /></i></div>
            <h3>{title}</h3><p>{text}</p>
          </li>)}</ol>
        </section>

        <section className="landing-container landing-section" aria-label="Coding Blocks at a glance">
          <div className="landing-stats">
            {stats.map(({ value, label, icon: Icon, tone }) => <div key={label} className={'tone-' + tone}>
              <span><Icon aria-hidden="true" /></span>
              <div><strong>{value}</strong><small>{label}</small></div>
            </div>)}
          </div>
        </section>

        <section className="landing-container landing-section" aria-labelledby="mentors-title">
          <div className="landing-section-heading">
            <h2 id="mentors-title" className="landing-title">The people answering your doubts</h2>
            <p className="landing-note">Meet the Coding Blocks team</p>
          </div>
          <div className="landing-mentors">
            {mentors.map(({ name, image, tone }) => <article key={name} className={'tone-' + tone}>
              <img src={'/cb-brand/mentors/' + image + '.webp'} alt="" width="494" height="494" loading="lazy" decoding="async" />
              <h3>{name}</h3>
              <p>Coding Blocks mentor</p>
            </article>)}
          </div>
        </section>

        <section id="questions" className="landing-container landing-section landing-questions" aria-labelledby="questions-title">
          <h2 id="questions-title" className="landing-title">Questions from students</h2>
          <div className="landing-faq">
            {questions.map(({ title, text, icon: Icon, tone }, index) => <details key={title} open={index === 0}>
              <summary>
                <span className={'landing-tint tone-' + tone}><Icon aria-hidden="true" /></span>
                <strong>{title}</strong><span className="landing-faq-toggle" aria-hidden="true" />
              </summary>
              <p>{text}</p>
            </details>)}
          </div>
        </section>

        <section id="enrolment" className="landing-container landing-section landing-enrol-section" aria-labelledby="enrolment-title">
          <div className="landing-enrol">
            <div>
              <h2 id="enrolment-title" className="landing-title">Your next lecture is one click away.</h2>
              <p>Log in or create a Classroom account.</p>
              <div className="landing-actions"><PortalLogin /><PortalLogin enrolment>Create an account</PortalLogin></div>
            </div>
            <Mosaic kind="enrol" tiles={12} />
          </div>
        </section>
      </div>
    </main>
    <SiteFooter />
  </>;
}
