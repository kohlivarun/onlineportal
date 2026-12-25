import IdentityApp from './identity';
import { renderPortal } from './portal-root';

const path = location.pathname.replace(/\/+$/, '') || '/';
renderPortal(<IdentityApp path={path} />);
