import { toast } from '@/utils/toast'
import { NO_PAGE_EDIT_PERMISSION_MESSAGE } from './canEdit'

/** The editor's answer to a save refused by the page edit permission check. */
export function showNoPageEditPermissionNotice(): void {
  toast({ message: NO_PAGE_EDIT_PERMISSION_MESSAGE, duration: 8000 })
}
