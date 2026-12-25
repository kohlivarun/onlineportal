import { ArrowDownRight, ArrowRight, ClipboardCheck, NotebookPen, Play, RefreshCw, Video } from 'lucide-react';
import { PortalLogin } from './chrome';
import { Captions, CircleCheck } from './icons';

export function Mosaic({ kind, tiles }) {
  return <div className={'landing-mosaic landing-' + kind + '-mosaic'} aria-hidden="true">
    {Array.from({ length: tiles }, (_, index) => <i key={index} />)}
  </div>;
}

export function HomeHero() {
  return <section className="landing-hero" aria-labelledby="home-title">
    <div className="landing-container landing-hero-grid">
      <div className="landing-hero-copy">
        <a className="landing-preview-pill" href="#tour"><span>PREVIEW</span> See the classroom between classes</a>
        <h1 id="home-title">Your classroom,<br />between <mark>classes.</mark></h1>
        <p>Watch your Coding Blocks lectures, ask questions under the video, solve assignments, and see exactly how far you’ve come.</p>
        <div id="sign-in" className="landing-actions">
          <PortalLogin>Log in to my courses <ArrowRight aria-hidden="true" /></PortalLogin>
          <a className="landing-button landing-button-secondary" href="#tour">Take a quick tour</a>
        </div>
        <div className="landing-note">Already enrolled? Your courses are waiting <ArrowDownRight aria-hidden="true" /></div>
      </div>
      <div className="landing-hero-art" aria-label="Illustration of the Coding Blocks lesson player">
        <Mosaic kind="hero" tiles={30} />
        <div className="landing-player-preview">
          <div className="landing-player-dark">
            <div className="landing-code-screen">
              <pre aria-label="Binary search example"><code><span className="code-keyword">int</span>{' '}<span className="code-fn">binarySearch</span>(<span className="code-keyword">int</span> a[], <span className="code-keyword">int</span> n, <span className="code-keyword">int</span> key) {'{\n  '}<span className="code-keyword">int</span>{' lo = '}<span className="code-number">0</span>, hi = n - <span className="code-number">1</span>{';\n  '}<span className="code-keyword">while</span>{' (lo <= hi) {\n    '}<span className="code-keyword">int</span>{' mid = lo + (hi - lo) / '}<span className="code-number">2</span>;</code></pre>
              <a className="landing-player-play" href="#tour" aria-label="Explore the lesson player preview"><Play fill="currentColor" aria-hidden="true" /></a>
            </div>
            <div className="landing-player-controls" aria-hidden="true">
              <Video /><span>12:40 / 38:05</span><span className="landing-player-timeline" /><span>1.5×</span><Captions />
            </div>
          </div>
          <div className="landing-player-caption">
            <div><strong>Lecture 14 · Binary Search on Answers</strong><span>C++ Master Course</span></div>
            <div className="landing-question">
              <span className="landing-avatar">PN</span>
              <div><span><b>12:40</b> Why use lo + (hi − lo) / 2?</span><small><CircleCheck aria-hidden="true" /> Answered by a TA</small></div>
            </div>
          </div>
        </div>
        <div className="landing-float landing-float-assignment">
          <span className="landing-tint tone-orange"><ClipboardCheck aria-hidden="true" /></span>
          <div><strong>Assignment 3</strong><small>8/10 test cases passed</small></div>
        </div>
        <div className="landing-float landing-float-note">
          <span className="landing-tint tone-yellow"><NotebookPen aria-hidden="true" /></span>
          <div><strong>Note saved at 21:03</strong><small>“overflow when lo + hi”</small></div>
        </div>
        <div className="landing-float landing-float-progress">
          <span className="landing-tint tone-teal"><RefreshCw aria-hidden="true" /></span>
          <div><strong>62% complete</strong><small>Chapter 5 of 9 · on track</small></div>
        </div>
      </div>
    </div>
  </section>;
}
