/**
 * The app as startApp loads it, once the settings are known to be present
 * (#552). The two imports keep main.tsx's old order: App's stylesheets first,
 * then index.css, so the cascade is the one it was when main.tsx imported both
 * statically. scripts/css-colour/check-move.mjs reads the frontend's CSS load
 * order from this file.
 */
import App from './App';
import './index.css';

export default App;
