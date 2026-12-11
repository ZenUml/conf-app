import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { ref } from 'vue'

vi.mock('@/utils/upgradeTracking', () => ({
  trackUpgradeEvent: vi.fn(),
  UpgradeEventName: {
    MODAL_SHOWN: 'upgrade_modal_shown',
    MODAL_DISMISSED: 'upgrade_modal_dismissed',
    PAYWALL_CONTINUED_EDITING: 'paywall_continued_editing',
    PAYWALL_CONTINUE_USED: 'paywall_continue_used',
    PAYWALL_ATTEMPTS_EXHAUSTED: 'paywall_attempts_exhausted',
    ADVOCACY_MESSAGE_COPIED: 'advocacy_message_copied',
    ADVOCACY_DRAFT_PREVIEW_CLICKED: 'advocacy_draft_preview_clicked',
    EXTENSION_REQUEST_CLICKED: 'extension_request_clicked',
  },
  UIComponent: {
    MODAL: 'modal',
  },
}))

vi.mock('@/composables/useCustomerSuccessService', () => ({
  useCustomerSuccessService: () => ({
    spaceKey: ref('engineering-architecture'),
  }),
  getUpgradeContext: () => ({
    macro_count: 100,
    macro_limit: 100,
    macro_usage_pct: 100,
    space_key: 'engineering-architecture',
  }),
}))

vi.mock('@/model/globals/forgeGlobal', () => ({
  default: {
    isForge: false,
    forgeContext: {
      accountId: 'account-123',
      extension: {
        content: { id: 'page-456' },
      },
    },
  },
  openUrl: vi.fn().mockResolvedValue(undefined),
}))

import UpgradePrompt from '@/components/UpgradePrompt/UpgradePrompt.vue'
import { trackUpgradeEvent } from '@/utils/upgradeTracking'
import { openUrl } from '@/model/globals/forgeGlobal'

const baseProps = {
  visible: true,
  macrosCreated: 105,
  macrosLimit: 100,
  upgradeUrl: 'https://marketplace.example/upgrade',
  enterpriseBundleUrl: 'https://stripe.example/bundle',
}

describe('UpgradePrompt', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    document.body.innerHTML = ''
  })

  afterEach(() => {
    document.body.innerHTML = ''
    vi.useRealTimers()
  })

  it('tracks upgrade_modal_shown when mounted already visible', () => {
    const wrapper = mount(UpgradePrompt, {
      props: baseProps,
      attachTo: document.body,
    })

    expect(trackUpgradeEvent).toHaveBeenCalledWith(
      'upgrade_modal_shown',
      expect.objectContaining({
        macro_count: 100,
      })
    )
    // trigger_source was removed (docs/analytics/property-naming.md, G13); action_type replaces it.
    expect(vi.mocked(trackUpgradeEvent).mock.calls[0][1]).not.toHaveProperty('trigger_source')

    wrapper.unmount()
  })

  it('draft card is collapsed by default and shows the toggle button', () => {
    const wrapper = mount(UpgradePrompt, {
      props: baseProps,
      attachTo: document.body,
    })

    expect(document.querySelector('[data-testid="advocacy-draft-body"]')).toBeNull()
    const toggle = document.querySelector('[data-testid="draft-toggle-btn"]') as HTMLButtonElement
    expect(toggle).toBeTruthy()
    expect(toggle.textContent).toContain('Preview the draft before you copy')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')

    wrapper.unmount()
  })

  it('renders the draft card with interpolated values after expanding the toggle', async () => {
    const wrapper = mount(UpgradePrompt, {
      props: baseProps,
      attachTo: document.body,
    })

    const toggle = document.querySelector('[data-testid="draft-toggle-btn"]') as HTMLButtonElement
    toggle.click()
    await Promise.resolve()

    expect(trackUpgradeEvent).toHaveBeenCalledWith(
      'advocacy_draft_preview_clicked',
      expect.objectContaining({
        ui_component: 'modal',
        expanded: true,
        macro_count: 100,
      })
    )

    const draftBody = document.querySelector('[data-testid="advocacy-draft-body"]') as HTMLElement
    expect(draftBody).toBeTruthy()
    expect(draftBody.textContent).toContain('engineering-architecture')
    expect(draftBody.textContent).toContain('105')
    expect(draftBody.textContent).toContain('100 macros')
    expect(draftBody.textContent).toContain('https://marketplace.example/upgrade')
    expect(draftBody.textContent).toContain('https://stripe.example/bundle')
    expect(toggle.getAttribute('aria-expanded')).toBe('true')

    wrapper.unmount()
  })

  it('tracks advocacy_draft_preview_clicked with expanded false when collapsing the draft', async () => {
    const wrapper = mount(UpgradePrompt, {
      props: baseProps,
      attachTo: document.body,
    })

    const toggle = document.querySelector('[data-testid="draft-toggle-btn"]') as HTMLButtonElement
    toggle.click()
    await Promise.resolve()
    vi.mocked(trackUpgradeEvent).mockClear()

    toggle.click()
    await Promise.resolve()

    expect(trackUpgradeEvent).toHaveBeenCalledTimes(1)
    expect(trackUpgradeEvent).toHaveBeenCalledWith(
      'advocacy_draft_preview_clicked',
      expect.objectContaining({
        ui_component: 'modal',
        expanded: false,
        macro_count: 100,
      })
    )

    wrapper.unmount()
  })

  it('copies the templated message to the clipboard on advocacy button click and fires advocacy_message_copied', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true })

    const wrapper = mount(UpgradePrompt, {
      props: baseProps,
      attachTo: document.body,
    })

    const button = document.querySelector('[data-testid="advocacy-copy-btn"]') as HTMLButtonElement
    expect(button).toBeTruthy()
    expect(button.textContent).toContain('Copy upgrade request')

    button.click()
    await new Promise((r) => setTimeout(r, 0))

    expect(writeText).toHaveBeenCalledTimes(1)
    const copiedMessage = writeText.mock.calls[0][0]
    expect(copiedMessage).toContain('engineering-architecture')
    expect(copiedMessage).toContain('105 of 100 macros')
    expect(copiedMessage).toContain('https://marketplace.example/upgrade')
    expect(copiedMessage).toContain('https://stripe.example/bundle')
    expect(copiedMessage).toContain('$299/yr/space')
    expect(copiedMessage).toContain('ZenUML for Confluence Lite')

    expect(trackUpgradeEvent).toHaveBeenCalledWith(
      'advocacy_message_copied',
      expect.objectContaining({
        ui_component: 'modal',
        macro_count: 100,
        space_key: 'engineering-architecture',
      })
    )

    wrapper.unmount()
  })

  it('holds the copied state for 2.5 seconds, fades, then reverts to default', async () => {
    vi.useFakeTimers()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true })

    const wrapper = mount(UpgradePrompt, {
      props: baseProps,
      attachTo: document.body,
    })

    const button = () =>
      document.querySelector('[data-testid="advocacy-copy-btn"]') as HTMLButtonElement
    button().click()
    // Allow the async clipboard promise to resolve.
    await vi.advanceTimersByTimeAsync(0)

    expect(button().textContent).toContain('Copied')

    // Still confirming at 2s: the hold is 2.5s, then a 0.3s fade.
    await vi.advanceTimersByTimeAsync(2000)
    expect(button().textContent).toContain('Copied')

    await vi.advanceTimersByTimeAsync(800)
    expect(button().textContent).toContain('Copy upgrade request')

    wrapper.unmount()
  })

  it('falls back to the manual textarea when clipboard write fails', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('blocked'))
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true })
    // Simulate execCommand also failing.
    document.execCommand = vi.fn().mockReturnValue(false)

    const wrapper = mount(UpgradePrompt, {
      props: baseProps,
      attachTo: document.body,
    })

    const button = document.querySelector('[data-testid="advocacy-copy-btn"]') as HTMLButtonElement
    button.click()
    await new Promise((r) => setTimeout(r, 0))

    const fallback = document.querySelector(
      '[data-testid="advocacy-fallback-textarea"]'
    ) as HTMLTextAreaElement
    expect(fallback).toBeTruthy()
    expect(fallback.value).toContain('engineering-architecture')

    // Tracking event should NOT fire on failure.
    const advocacyCalls = (trackUpgradeEvent as any).mock.calls.filter(
      (c: unknown[]) => c[0] === 'advocacy_message_copied'
    )
    expect(advocacyCalls.length).toBe(0)

    wrapper.unmount()
  })

  it('emits continueEditing and tracks paywall_continued_editing on footer button click', async () => {
    const wrapper = mount(UpgradePrompt, {
      props: baseProps,
      attachTo: document.body,
    })

    const continueButton = document.querySelector(
      '[data-testid="continue-editing-btn"]'
    ) as HTMLButtonElement
    continueButton.click()
    await Promise.resolve()

    expect(trackUpgradeEvent).toHaveBeenCalledWith('paywall_continued_editing')
    expect(wrapper.emitted('continueEditing')).toBeTruthy()

    wrapper.unmount()
  })

  it('shows the remaining continue attempts when attempts are enforced', () => {
    const wrapper = mount(UpgradePrompt, {
      props: {
        ...baseProps,
        remainingContinueAttempts: 3,
      },
      attachTo: document.body,
    })

    const continueButton = document.querySelector(
      '[data-testid="continue-editing-btn"]'
    ) as HTMLButtonElement
    expect(continueButton).toBeTruthy()
    expect(continueButton.textContent).toContain('Continue editing without upgrading (3)')
    expect(continueButton.getAttribute('title')).toContain(
      'You have 3 temporary continue attempts left before editing is blocked for you in this space.'
    )

    wrapper.unmount()
  })

  it('removes continue editing when continue attempts are exhausted', () => {
    const wrapper = mount(UpgradePrompt, {
      props: {
        ...baseProps,
        remainingContinueAttempts: 0,
      },
      attachTo: document.body,
    })

    const exhaustedCopy = document.querySelector(
      '[data-testid="continue-attempts-exhausted"]'
    ) as HTMLElement
    expect(exhaustedCopy.textContent).toContain('Your diagrams are safe — request an extension above to resume editing.')
    expect(exhaustedCopy.textContent).not.toContain('(0)')
    expect(exhaustedCopy.getAttribute('title')).toContain(
      'No continue attempts remain. Your diagrams still render; request an extension or upgrade to keep editing.'
    )
    expect(document.querySelector('[data-testid="continue-editing-btn"]')).toBeNull()
    expect(document.querySelector('[data-testid="request-extension-btn"]')).toBeTruthy()
    expect(document.querySelector('[data-testid="advocacy-copy-btn"]')).toBeTruthy()

    wrapper.unmount()
  })

  it('tracks continue attempt usage and exhaustion when the last attempt is used', async () => {
    const wrapper = mount(UpgradePrompt, {
      props: {
        ...baseProps,
        remainingContinueAttempts: 1,
        actionType: 'page_editor',
      },
      attachTo: document.body,
    })

    const continueButton = document.querySelector(
      '[data-testid="continue-editing-btn"]'
    ) as HTMLButtonElement
    continueButton.click()
    await Promise.resolve()

    expect(trackUpgradeEvent).toHaveBeenCalledWith(
      'paywall_continue_used',
      expect.objectContaining({
        action_type: 'page_editor',
        remaining_attempts_before: 1,
        remaining_attempts_after: 0,
        storage_source: 'local_storage',
      })
    )
    expect(trackUpgradeEvent).toHaveBeenCalledWith(
      'paywall_attempts_exhausted',
      expect.objectContaining({
        action_type: 'page_editor',
        remaining_attempts_before: 1,
        remaining_attempts_after: 0,
        storage_source: 'local_storage',
      })
    )
    expect(wrapper.emitted('continueEditing')).toBeTruthy()

    wrapper.unmount()
  })

  it('opens support request link, copies extension details, and tracks the request click', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    const wrapper = mount(UpgradePrompt, {
      props: baseProps,
      attachTo: document.body,
    })

    const button = document.querySelector('[data-testid="request-extension-btn"]') as HTMLButtonElement
    button.click()
    await new Promise((r) => setTimeout(r, 0))

    expect(writeText).toHaveBeenCalledTimes(1)
    const copiedMessage = writeText.mock.calls[0][0]
    expect(copiedMessage).toContain('Request: Temporary Lite editing extension')
    expect(copiedMessage).toContain('Space key: engineering-architecture')
    expect(copiedMessage).toContain('Macro count: 105')
    expect(copiedMessage).toContain('Limit: 100')
    expect(copiedMessage).toContain('User account ID: account-123')
    expect(copiedMessage).toContain('Page ID: page-456')

    expect(trackUpgradeEvent).toHaveBeenCalledWith(
      'extension_request_clicked',
      expect.objectContaining({
        ui_component: 'modal',
        copied_request_details: true,
        request_url: expect.stringContaining(
          'https://zenuml.atlassian.net/servicedesk/customer/portal/1/group/1/create/9?'
        ),
        macro_count: 100,
        space_key: 'engineering-architecture',
      })
    )
    const openedUrl = new URL(vi.mocked(openUrl).mock.calls[0][0] as string)
    expect(`${openedUrl.origin}${openedUrl.pathname}`).toBe(
      'https://zenuml.atlassian.net/servicedesk/customer/portal/1/group/1/create/9'
    )
    expect(openedUrl.searchParams.get('description')).toBe(copiedMessage)
    expect(openedUrl.searchParams.get('customfield_10070')).toBe('10037')

    const status = document.querySelector('[data-testid="request-extension-status"]') as HTMLElement
    expect(status.textContent).toContain('pre-filled')

    wrapper.unmount()
  })
})
