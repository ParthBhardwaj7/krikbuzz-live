import { config } from './config';
import { startApp } from './app';

void startApp().then(() => console.log(`Krikbuzz Live is on http://localhost:${config.port}`), (e) => { console.error(e); process.exit(1); });
