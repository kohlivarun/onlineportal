import { useEffect, useState } from 'react';
import { Menu, Moon, Sun, X } from 'lucide-react';

const navigation = [
  ['My courses', '/app/classroom'],
  ['Learn', '#features'],
  ['Practice', 'https://hack.codingblocks.com/'],
  ['Get Hired', 'https://hire.codingblocks.com/'],
  ['IDE', 'https://ide.codingblocks.com/'],
];

const footerColumns = [
  ['Learning', [
    ['My courses', '/app/classroom'], ['Live classes', '#features'], ['Doubts', '#features'], ['Certificates', '#questions'],
  ]],
  ['Coding Blocks', [
    ['HackerBlocks', 'https://hack.codingblocks.com/'], ['IDE', 'https://ide.codingblocks.com/'], ['About us', 'https://www.codingblocks.com/aboutus.html'],
  ]],
  ['Support', [
    ['Contact us', 'https://www.codingblocks.com/contact.html'], ['Technical support', 'mailto:support@codingblocks.com'], ['Student questions', '#questions'],
  ]],
];

function Brand({ lazy }) {
  return <a className="landing-brand" href="/" aria-label="Coding Blocks Classroom home">
    <img src="/cb-brand/coding-blocks-icon.png" alt="" width="38" height="38" loading={lazy ? 'lazy' : undefined} />
    <span><strong>Coding Blocks</strong><small>Classroom</small></span>
  </a>;
}

export function PortalLogin({ children = 'Log in', enrolment = false }) {
  return <a className="landing-button landing-button-primary" href={enrolment ? '/sign-in?mode=register' : '/sign-in'}>{children}</a>;
}

export function SiteHeader() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [dark, setDark] = useState(() => document.cookie.split(';').some(cookie => cookie.trim() === 'cb_landing_theme=dark'));
  useEffect(() => {
    document.documentElement.dataset.landingTheme = dark ? 'dark' : 'light';
    return () => { delete document.documentElement.dataset.landingTheme; };
  }, [dark]);

  function toggleTheme() {
    const mode = dark ? 'light' : 'dark';
    document.cookie = 'cb_landing_theme=' + mode + '; Path=/; SameSite=Lax; Max-Age=31536000';
    setDark(!dark);
  }

  return <header className="landing-header" onKeyDown={event => { if (event.key === 'Escape') setMenuOpen(false); }}>
    <div className="landing-container landing-header-inner">
      <Brand />
      <nav id="site-nav" className={'landing-nav' + (menuOpen ? ' is-open' : '')} aria-label="Main navigation">
        {navigation.map(([label, href]) => <a key={href} href={href} onClick={() => setMenuOpen(false)}>{label}</a>)}
        <a className="landing-mobile-enrol" href="#enrolment" onClick={() => setMenuOpen(false)}>Have an enrolment code?</a>
      </nav>
      <div className="landing-header-actions">
        <button className="landing-icon-button" type="button" aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'} onClick={toggleTheme}>
          {dark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
        </button>
        <a className="landing-header-enrol" href="#enrolment">Have an enrolment code?</a>
        <PortalLogin />
        <button className="landing-icon-button landing-menu-button" type="button" aria-controls="site-nav" aria-expanded={menuOpen}
          aria-label={menuOpen ? 'Close menu' : 'Open menu'} onClick={() => setMenuOpen(!menuOpen)}>
          {menuOpen ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
        </button>
      </div>
    </div>
  </header>;
}

export function SiteFooter() {
  return <footer className="landing-footer">
    <div className="landing-container">
      <div className="landing-footer-grid">
        <div>
          <Brand lazy />
          <p>The learning portal for Coding Blocks students.</p>
          <div className="landing-socials">
            <a aria-label="Coding Blocks on YouTube" href="https://www.youtube.com/codingblocksindia">YT</a>
            <a aria-label="Coding Blocks on Instagram" href="https://www.instagram.com/codingblocks/">IG</a>
            <a aria-label="Coding Blocks on GitHub" href="https://github.com/coding-blocks">GH</a>
          </div>
        </div>
        {footerColumns.map(([title, links]) => <nav key={title} aria-label={title}>
          <h2>{title}</h2>
          <ul>{links.map(([name, href]) => <li key={name}><a href={href}>{name}</a></li>)}</ul>
        </nav>)}
      </div>
      <div className="landing-footer-bottom"><p>© Coding Blocks Pvt. Ltd.</p><a href="mailto:support@codingblocks.com">Need help? Contact technical support.</a></div>
    </div>
  </footer>;
}
