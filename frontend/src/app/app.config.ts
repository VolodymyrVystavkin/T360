import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { protectedApiInterceptor } from './accounts/protected-api.interceptor';
import { appRoutes } from './app.routes';
import { loadingInterceptor } from './loading/loading.interceptor';
export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideHttpClient(withInterceptors([loadingInterceptor, protectedApiInterceptor])),
    provideRouter(appRoutes),
  ],
};
