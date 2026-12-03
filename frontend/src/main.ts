import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';
import { legacyRoute } from './app/legacy-location';

const legacy = legacyRoute(location.hash);
if (legacy) history.replaceState(history.state, '', legacy);

bootstrapApplication(App, appConfig)
  .catch((err) => console.error(err));
