import { DiagramType } from "@/model/Diagram/Diagram";
import { trackEvent, addonKey, serializeError } from '@/utils/window';
import {
  getClientDomain,
} from "@/utils/ContextParameters/ContextParameters";
import { callRemote } from '@/utils/requestUtil';

import { isMicroSyncBlocked } from './microSyncBlocklist';

export async function syncCustomContent(customContent: any, diagramType: DiagramType, macroUuid: string) {
  try {
    const clientDomain = getClientDomain();

    if (isMicroSyncBlocked(clientDomain)) {
      console.info('Skipping custom content sync for blocked client domain hash');
      return;
    }

    const data = {
      clientDomain,
      addonKey: addonKey(),
      contentId: customContent.id,
      customContentId: customContent.id,
      diagramType: diagramType,
      macroUuid: macroUuid,
    };

    await callRemote('/forge-custom-content', 'POST', data);
    trackEvent('', 'sync_custom_content', 'success');

  } catch (e) {
    console.error('Error when syncing custom content', { contentId: customContent?.id, diagramType, macroUuid }, e);
    trackEvent(serializeError(e), 'sync_custom_content', 'error');
  }
}
