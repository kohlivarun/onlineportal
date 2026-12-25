import { useState } from 'react';
import { Check, Circle, ClipboardList, ListChecks, MessagesSquare, Play } from 'lucide-react';
import { PortalLogin } from './chrome';

const choices = [
  {
    name: 'C++ Master', lecture: 'Lecture 14 · Binary Search on Answers', rest: '25 min left', progress: 33,
    chapters: [
      { name: 'Basics & Loops', done: 12, total: 12 }, { name: 'Arrays', done: 9, total: 9 },
      { name: 'Strings', done: 8, total: 8 }, { name: 'Recursion', done: 10, total: 10 },
      { name: 'Searching & Sorting', done: 6, total: 11 }, { name: 'Dynamic Programming', done: 0, total: 14 },
    ],
    assignment: 'Assignment 3 · Searching', quiz: 'Chapter 5 quiz',
  },
  {
    name: 'Java Master', lecture: 'Lecture 9 · Classes and Objects', rest: '14 min left', progress: 62,
    chapters: [
      { name: 'Java Fundamentals', done: 8, total: 8 }, { name: 'Arrays', done: 6, total: 6 },
      { name: 'Object-oriented Programming', done: 4, total: 9 }, { name: 'Collections', done: 0, total: 8 },
    ],
    assignment: 'Assignment 2 · Classes', quiz: 'Object-oriented programming quiz',
  },
  {
    name: 'Full Stack', lecture: 'Lecture 8 · Building a REST API', rest: '18 min left', progress: 48,
    chapters: [
      { name: 'HTML & CSS', done: 10, total: 10 }, { name: 'JavaScript', done: 11, total: 11 },
      { name: 'Node.js & APIs', done: 5, total: 12 }, { name: 'Databases', done: 0, total: 8 },
    ],
    assignment: 'Assignment 4 · REST API', quiz: 'Node.js quiz',
  },
]

export function LandingDashboard() {
  const [selected, setSelected] = useState(0);
  const course = choices[selected];
  return <section id="tour" className="landing-container landing-section" aria-labelledby="tour-title">
    <p className="landing-note landing-section-note">What you’ll see after you log in</p>
    <h2 id="tour-title" className="landing-title">Pick up exactly where you<br className="landing-desktop-break" /> stopped</h2>
    <div className="landing-dashboard">
      <header className="landing-dashboard-header">
        <div className="landing-dashboard-identity">
          <span className="landing-avatar">AS</span>
          <div><strong>Good evening, Aarav</strong><small>Sample student dashboard</small></div>
        </div>
        <div className="landing-preview-tabs" role="group" aria-label="Choose a sample course">
          {choices.map((choice, index) => <button key={choice.name} type="button" aria-pressed={selected === index}
            onClick={() => setSelected(index)}>{choice.name}</button>)}
        </div>
      </header>
      <div className="landing-dashboard-grid">
        <div>
          <div className="landing-resume">
            <span className="landing-resume-art" aria-hidden="true"><Play fill="currentColor" /></span>
            <div className="landing-resume-content">
              <span>CONTINUE WATCHING</span>
              <strong>{course.lecture}</strong>
              <div className="landing-resume-progress"><progress value={course.progress} max="100" aria-label="Example lecture progress" /><small>{course.rest}</small></div>
            </div>
            <PortalLogin>Resume</PortalLogin>
          </div>
          <div className="landing-preview-items">
            <div><span className="landing-tint tone-teal"><ClipboardList aria-hidden="true" /></span><span><strong>{course.assignment}</strong><small>8/10 tests passed</small></span></div>
            <div><span className="landing-tint tone-violet"><ListChecks aria-hidden="true" /></span><span><strong>{course.quiz}</strong><small>Not started</small></span></div>
            <div><span className="landing-tint tone-pink"><MessagesSquare aria-hidden="true" /></span><span><strong>2 new replies</strong><small>On your question at 12:40</small></span></div>
          </div>
        </div>
        <div className="landing-chapters">
          <h3>Chapters</h3>
          <ul>{course.chapters.map(chapter => <li key={chapter.name} className={chapter.done > 0 && chapter.done < chapter.total ? 'in-progress' : undefined}>
            <span className="chapter-icon" aria-hidden="true">
              {chapter.done === chapter.total ? <Check /> : chapter.done > 0 ? <Play fill="currentColor" /> : <Circle />}
            </span>
            <span>{chapter.name}</span><small>{chapter.done + '/' + chapter.total}</small>
          </li>)}</ul>
        </div>
      </div>
    </div>
  </section>;
}
