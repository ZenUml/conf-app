import { OkResponse } from './OkResponse';

/**
 * Accepts the Connect `uninstalled` lifecycle call and records nothing.
 *
 * Only the AsyncAPI manifest still declares this call (scripts/forge-wizard.mjs
 * removes it from the other variants), and in production the AsyncAPI worker
 * answers it itself. Uninstalls are read from the daily install lists
 * (docs/ops/delete-site-data.md), not from here.
 */
export const onRequest: PagesFunction = async () => OkResponse();
