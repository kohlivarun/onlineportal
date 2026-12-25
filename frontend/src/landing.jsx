import Home from './home';
import { renderPortal } from './portal-root';

if (document.cookie.split(';').some(cookie => cookie.trim() === 'cb_landing_theme=dark')) {
  document.documentElement.dataset.landingTheme = 'dark';
}

renderPortal(<Home />);
