/**
 * Daily dedupe for agent_link_mcp_button_shown.
 *
 * The event is the denominator for Connect MCP dialog opens. Fired once per
 * macro it would cost what copy_for_ai_impression did (19% of billable
 * volume), so it is limited to one event per viewer per UTC day. The record
 * lives in localStorage, keyed per site and account, so it is shared by every
 * macro the viewer sees in this app. When storage is unavailable nothing is
 * emitted: without the dedupe, an event per macro is the cost being avoided.
 */

import { isDecemberEmergencyBudgetActive } from '@/lib/octoberBudgetWindow.js'
import { DECEMBER_EMERGENCY_RATE, DECEMBER_SAMPLED_MCP_PLACEMENTS } from '@/lib/decemberEmergencySampling.js'

const KEY_PREFIX = 'zenuml.connectMcpShown'

/**
 * December 2026 emergency window: the header button placements (toolbar,
 * more_menu) keep 10% of their daily impressions, stamped `sample_rate`; the
 * promotional entry points are unchanged. Applied after the daily dedupe, so
 * a dropped impression is not retried that day.
 */
export function mcpButtonShownSample(
  placement: string | null | undefined,
  now: number = Date.now(),
  random: () => number = Math.random,
): { keep: boolean; rate: number } {
  if (!placement || !DECEMBER_SAMPLED_MCP_PLACEMENTS.has(placement) || !isDecemberEmergencyBudgetActive(now)) {
    return { keep: true, rate: 1 }
  }
  return { keep: random() < DECEMBER_EMERGENCY_RATE, rate: DECEMBER_EMERGENCY_RATE }
}

export interface ShownScope {
  cloudId?: string | null
  accountId?: string | null
  /**
   * A promo placement (fullscreen_card, editor_new_diagram, editor_tip) gets
   * its own daily record, so one surface's impression does not hide another
   * surface's denominator. The header button (toolbar / More menu) keeps the
   * original unsuffixed key.
   */
  placement?: string | null
}

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>

function defaultStorage(): Storage | null {
  try {
    return window.localStorage ?? null
  } catch {
    return null
  }
}

function utcDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10)
}

export function createConnectMcpShownRecord(
  scope: ShownScope,
  storage: Storage | null = defaultStorage(),
  clock: () => number = Date.now,
) {
  const key = `${KEY_PREFIX}:${scope.cloudId || '-'}:${scope.accountId || '-'}${scope.placement ? `:${scope.placement}` : ''}`

  return {
    /**
     * Record that the button was shown. True when this is the viewer's first
     * showing today, i.e. when agent_link_mcp_button_shown should be emitted.
     */
    recordShown(): boolean {
      if (!storage) return false
      try {
        const today = utcDay(clock())
        if (storage.getItem(key) === today) return false
        storage.setItem(key, today)
        return true
      } catch {
        return false
      }
    },
  }
}

export type ConnectMcpShownRecord = ReturnType<typeof createConnectMcpShownRecord>
