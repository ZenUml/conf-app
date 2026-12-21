import { createApp } from 'vue';
import GetStarted from '@/components/GetStarted/GetStarted.vue';
import { trackEvent } from '@/utils/window';
import globals from '@/model/globals';
import { trackEntryPointExposed } from '@/utils/analytics/entryPointExposed';
import { currentAppPageSurface } from '@/utils/analytics/appPage';
import { resolveAppPageAssignment } from '@/utils/appPageExperiment';
import { appPageArmProp } from '@/utils/appPageArm';

export async function handleGetStartedRoute() {
  try {
    // Initialize context
    await globals.apWrapper.initializeContext();
    // Funnel exposure, deduped per account x site per 30 days (catalog.ts).
    // Two modules render this page: the app's page in the Apps menu
    // (confluence:globalPage) and the admin Get Started page
    // (confluence:globalSettings).
    const surface = currentAppPageSurface();
    trackEntryPointExposed(surface);

    // Track page view. page_type predates the Apps page entry and stays as it
    // was for saved reports; entry_point_surface tells the two entries apart.
    trackEvent('', 'get_started_route_accessed', 'forge_get_started', {
      page_type: 'global_settings_get_started',
      entry_point_surface: surface,
      ...appPageArmProp(),
      version: '2025.04'
    });
    
    // The Apps-menu page of Lite and Full runs the app page A/B test
    // (utils/appPageExperiment.ts): the site's half decides the page while
    // app-page-workspace-enabled is on. The admin Get Started page keeps the
    // onboarding page. Bounded wait; any failure shows the old page.
    const product = import.meta.env.PRODUCT_TYPE;
    const workspace = surface === 'apps_page' && (product === 'lite' || product === 'full')
      && (await resolveAppPageAssignment().catch(() => null))?.showWorkspace === true;
    const root = workspace ? (await import('@/components/AppPage/AppPage.vue')).default : GetStarted;

    // Create and mount the Vue app
    const app = createApp(root);
    
    // Mount to the app container
    const container = document.getElementById('app');
    if (container) {
      app.mount(container);
    } else {
      console.error('App container not found');
    }
    
  } catch (error) {
    console.error('Error handling get started route:', error);
    trackEvent('', 'get_started_route_error', 'forge_get_started', {
      error_message: error.message
    });
  }
}
