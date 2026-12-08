import { createApp } from 'vue';
import GetStarted from '@/components/GetStarted/GetStarted.vue';
import { trackEvent } from '@/utils/window';
import globals from '@/model/globals';
import { trackEntryPointExposed } from '@/utils/analytics/entryPointExposed';
import forgeGlobal from '@/model/globals/forgeGlobal';

export async function handleGetStartedRoute() {
  try {
    // Initialize context
    await globals.apWrapper.initializeContext();
    // Funnel exposure, deduped per account x site per 30 days (catalog.ts).
    // Two modules render this page: the app's page in the Apps menu
    // (confluence:globalPage) and the admin Get Started page
    // (confluence:globalSettings).
    trackEntryPointExposed(
      forgeGlobal.forgeContext?.extension?.type === 'confluence:globalPage' ? 'apps_page' : 'admin_get_started',
    );
    
    // Track page view
    trackEvent('', 'get_started_route_accessed', 'forge_get_started', {
      page_type: 'global_settings_get_started',
      version: '2025.04'
    });
    
    // Create and mount the Vue app
    const app = createApp(GetStarted);
    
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
