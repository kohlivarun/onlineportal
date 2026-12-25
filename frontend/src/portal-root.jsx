import { Component } from 'react';
import { createRoot } from 'react-dom/client';

class PortalBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? <main className="container landing-section">
      <h1>This page could not load.</h1>
      <p>Reload the page or return to the Coding Blocks homepage.</p>
      <a className="button secondary" href="/">Go to homepage</a>
    </main> : this.props.children;
  }
}

export function renderPortal(page) {
  createRoot(document.getElementById('root')).render(<PortalBoundary>{page}</PortalBoundary>);
}
