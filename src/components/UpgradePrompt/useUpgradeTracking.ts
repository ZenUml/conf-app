import { ref, watch } from 'vue'
import { trackUpgradeEvent, UpgradeEventName, UIComponent } from '@/utils/upgradeTracking'
import { getUpgradeContext } from '@/composables/useCustomerSuccessService'
import type { PaywallActionType } from '@/utils/paywall/mountPaywallGate'

export function useUpgradeTracking(
  visible: () => boolean,
  onClose: () => void,
  actionType: () => PaywallActionType | undefined = () => undefined,
) {
  const modalShownTime = ref<number>(0)
  // Milliseconds since the modal opened (rule N4, docs/analytics/property-naming.md).
  // Replaces `time_spent` / `time_to_decision`, which were whole seconds with no unit suffix.
  const modalOpenDurationMs = () => Date.now() - modalShownTime.value

  watch(visible, (newVisible: boolean) => {
    if (newVisible) {
      modalShownTime.value = Date.now()
      trackUpgradeEvent(UpgradeEventName.MODAL_SHOWN, {
        action_type: actionType(),
        ...getUpgradeContext(),
      })
    }
  }, { immediate: true })

  const handleClose = () => {
    trackUpgradeEvent(UpgradeEventName.MODAL_DISMISSED, {
      action_type: actionType(),
      modal_open_duration_ms: modalOpenDurationMs(),
      ...getUpgradeContext(),
    })
    onClose()
  }

  const trackAdvocacyCopy = () => {
    trackUpgradeEvent(UpgradeEventName.ADVOCACY_MESSAGE_COPIED, {
      action_type: actionType(),
      ui_component: UIComponent.MODAL,
      modal_open_duration_ms: modalOpenDurationMs(),
      ...getUpgradeContext(),
    })
  }

  /** User toggled the collapsible advocacy draft preview in the paywall modal. */
  const trackAdvocacyDraftPreviewToggle = (expanded: boolean) => {
    trackUpgradeEvent(UpgradeEventName.ADVOCACY_DRAFT_PREVIEW_CLICKED, {
      action_type: actionType(),
      ui_component: UIComponent.MODAL,
      expanded,
      modal_open_duration_ms: modalOpenDurationMs(),
      ...getUpgradeContext(),
    })
  }

  const trackExtensionRequestClick = (copied: boolean, requestUrl: string) => {
    trackUpgradeEvent(UpgradeEventName.EXTENSION_REQUEST_CLICKED, {
      action_type: actionType(),
      ui_component: UIComponent.MODAL,
      copied_request_details: copied,
      request_url: requestUrl,
      modal_open_duration_ms: modalOpenDurationMs(),
      ...getUpgradeContext(),
    })
  }

  return {
    handleClose,
    trackAdvocacyCopy,
    trackAdvocacyDraftPreviewToggle,
    trackExtensionRequestClick,
  }
}
