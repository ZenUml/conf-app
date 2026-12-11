import { invokeRemote } from '@forge/api';

export async function handler(event, context) {
  const content = event?.content;
  if (event?.eventType !== 'avi:confluence:updated:page' || content?.type !== 'page' || content.subType === 'live') {
    return;
  }

  // Project the fields read by the analytics mapper. Do not forward the event
  // or any of its nested objects wholesale.
  const { space, version } = content;
  const result = await invokeRemote('connect', {
    path: '/forge-user-behavior',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eventType: event.eventType,
      atlassianId: event.atlassianId ?? context?.principal?.accountId,
      eventCreatedDate: event.eventCreatedDate,
      suppressNotifications: event.suppressNotifications,
      updateTrigger: event.updateTrigger,
      content: {
        id: content.id,
        type: content.type,
        status: content.status,
        space: space && { id: space.id, key: space.key, name: space.name },
        version: version && {
          number: version.number,
          when: version.when,
          by: version.by && { accountId: version.by.accountId },
        },
      },
    }),
  });
  if (!result.ok) {
    throw new Error(`page-behavior: remote returned ${result.status}`);
  }
}
