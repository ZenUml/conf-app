<template>
<!-- screen-capture-content class is used in Attachment.ts to select the node. -->
<div ref="viewerRoot" class="generic viewer" :class="{'generic--source-panel-open': isFullscreenMode && showSourcePanel}">
  <!-- The debug strip is a dev affordance for the inline macro. In the
       fullscreen modal it stacks above .viewer-frame, which is min-height:100vh,
       so the page ends up taller than the viewport and scrolls; it also eats the
       top of a surface whose whole point is showing the diagram large. -->
  <Debug v-if="!isFullscreenMode" />
    <!-- Syntax errors are surfaced by the SyntaxErrorBox (with AI Repair); no
         "Submit a ticket" error panel here. -->
    <!-- Embed/portal hosts request a chrome-less surface — render the diagram only. -->
    <template v-if="!isDisplayMode || hideHeader">
      <!-- Diagram comments (Figma 07.10): with no header row, a 32px strip
           above the drawing holds the Comment button and the comment-mode
           hint. Only once comments have started (flag on, signed-in reader); a
           read-only reader (F26) gets only the open count, no hint. -->
      <div v-if="commentEntry && isDisplayMode" class="viewer-comment-strip" :class="{ 'viewer-comment-strip--commenting': !!commentHint }" data-testid="viewer-comment-strip">
        <span v-if="commentEntry.canComment" class="viewer-comment-hint" role="status" aria-live="polite" data-testid="diagram-comments-hint" :title="commentHint || undefined">{{ commentHint }}</span>
        <span v-if="commentHint" class="viewer-comment-hint-visible viewer-comment-hint-visible--strip" aria-hidden="true" :title="commentHint">{{ commentHint }}</span>
        <DiagramCommentEntry :store="commentEntry" class="viewer-act-comment" />
      </div>
      <div class="screen-capture-content" ref="captureNode" :class="{'w-full': isWide, 'screen-capture-content--uncapped': fullscreenUncappedDiagram}">
        <slot></slot>
      </div>
    </template>

    <template v-else>
      <div class="viewer-frame" :class="{'viewer-frame--wide': isWide, 'viewer-frame--auto': !isWide, 'viewer-frame--fullscreen': isFullscreenMode, 'viewer-frame--export-entry': isExportEntryModal, 'viewer-frame--menu-open': moreMenuOpen, 'viewer-frame--content-pending': contentPending, 'viewer-frame--connect-mcp': showConnectMcpDialog}" :data-stage="isFullscreenMode ? null : headerStage" :data-spill="!isFullscreenMode && headerSpill ? headerSpill : null">
        <!-- viewer-body is a plain wrapper (no layout of its own) unless the
             Fullscreen Connect rail is showing, in which case it becomes a
             two-column flex row — see .viewer-body--with-agent-rail below. -->
        <div class="viewer-body" :class="{'viewer-body--with-agent-rail': agentLinkRailReserved, 'viewer-body--with-sidebar': !!$slots['viewer-sidebar']}">
        <div class="viewer-surface" :class="{'viewer-surface--hover': isHovering, 'viewer-surface--revealed': headerRevealed}"
             @mouseenter="isHovering = true" @mouseleave="isHovering = false"
             @focusin="onHeaderFocusIn" @focusout="onHeaderFocusOut">
          <!-- Top edge: title (left) + actions (right). Inline, the actions
               collapse in stages as the title runs out of room — see
               updateHeaderStage() and src/utils/viewerHeaderLayout.ts; the
               stage is published as data-stage on .viewer-frame. -->
          <div class="viewer-edge-top" :class="{ 'viewer-edge-top--commenting': !!commentHint }" :style="headerTitleSpace == null || isFullscreenMode ? null : { '--viewer-title-max': `${headerTitleSpace}px` }">
            <div class="viewer-title-area">
              <!-- Diagram comments (Figma 07.10): in comment mode the title
                   area is the hint bar. The live region exists from the start
                   so the hint is announced when comment mode starts. -->
              <span v-if="commentEntry && commentEntry.canComment" class="viewer-comment-hint" role="status" aria-live="polite" data-testid="diagram-comments-hint" :title="commentHint || undefined">{{ commentHint }}</span>
              <!-- What is seen: the full sentence, a short form, or the icon
                   and "Esc", whichever fits (updateHeaderStage picks it). The
                   live region above keeps the full sentence for screen readers. -->
              <span v-if="commentEntry && commentHint && commentHintForm !== 'none'" class="viewer-comment-hint-visible" aria-hidden="true" data-testid="diagram-comments-hint-visible" :title="commentHint"><template v-if="commentHintForm === 'icon'"><CursorArrowRaysIcon class="viewer-comment-hint-icon" />Esc</template><CursorArrowRaysIcon v-else-if="commentHintForm === 'mark'" class="viewer-comment-hint-icon" /><template v-else-if="commentHintForm === 'short'">{{ commentHintShort }}</template><template v-else>{{ commentHint }}</template></span>
              <span v-if="isEmbedded" class="viewer-embed-chip" title="Content is embedded from another page">EMBED</span>
              <LiveBadge
                v-if="showAgentLinkBadge"
                :state="agentLinkState"
                :last-activity-at="agentLinkLastActivityAt"
              />
              <!--
                ZEN-1170 Defect 2b: visible chip + tooltip when the diagram was
                loaded via orphan-sibling recovery. The disabled Edit button's
                title alone wouldn't surface on touch / for keyboard users —
                this chip is always visible and keyboard-focusable.
              -->
              <span
                v-if="diagram.recoveredFromOrphan"
                class="viewer-recovered-chip"
                role="status"
                :aria-label="recoveredFromOrphanMessage"
                tabindex="0"
                :title="recoveredFromOrphanMessage"
              >
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="viewer-recovered-chip-icon" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 1 0-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 0 0 2.25-2.25v-6.75a2.25 2.25 0 0 0-2.25-2.25H6.75a2.25 2.25 0 0 0-2.25 2.25v6.75a2.25 2.25 0 0 0 2.25 2.25Z" />
                </svg>
              </span>
              <!-- Inline title rename: the title itself is the affordance.
                   Click swaps it for a plain input (Enter / blur commit, Esc
                   cancels, blank refused). Same gate as the Edit button
                   (canRename) — the editor stays the place for everything
                   else, this just spares a modal round-trip for a one-word
                   change. Persistence: utils/renameDiagramTitle.ts. -->
              <!-- Off-screen twin of the draft, measured so the input keeps
                   the title's own footprint and grows with the text instead of
                   sitting in a fixed box — the frame is fit-content, so a
                   fixed-width input would widen the whole macro on click.
                   Placed BEFORE the button/input/span chain: its own v-if
                   must not sit between that chain's v-else-if and v-else. -->
              <span v-if="isRenaming" ref="renameMeasure" class="viewer-title-measure" aria-hidden="true">{{ renameDraft || 'Untitled diagram' }}</span>
              <button
                v-if="canRename && !isRenaming"
                type="button"
                class="viewer-title viewer-title--editable"
                :title="`${title} — click to rename`"
                :aria-label="`Rename diagram: ${title}`"
                data-testid="viewer-title-rename"
                ref="titleButton"
                @click="startRename"
              >
                <span class="viewer-title-text">{{ title }}</span>
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="viewer-title-pencil" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L6.832 19.82a4.5 4.5 0 0 1-1.897 1.13l-2.685.8.8-2.685a4.5 4.5 0 0 1 1.13-1.897L16.863 4.487Zm0 0L19.5 7.125" />
                </svg>
              </button>
              <input
                v-else-if="isRenaming"
                ref="renameInput"
                type="text"
                class="viewer-title viewer-title-input"
                :class="{ 'viewer-title-input--error': renameError, 'viewer-title-input--saving': isSavingRename }"
                aria-label="Diagram title"
                :aria-invalid="renameError ? 'true' : undefined"
                data-testid="viewer-title-input"
                maxlength="255"
                placeholder="Untitled diagram"
                autocomplete="off"
                spellcheck="false"
                :value="renameDraft"
                :disabled="isSavingRename"
                :style="renameInputWidth ? { width: renameInputWidth + 'px' } : undefined"
                @input="onRenameInput"
                @keydown.enter.prevent="commitRename"
                @keydown.esc.prevent="cancelRename"
                @blur="onRenameBlur"
                @copy="renameHadCopy = true"
              />
              <span v-else class="viewer-title" :title="title">{{ title }}</span>
              <!-- ADR-0013 5.6: the author's own sync state, from this
                   browser's local copy only (never shown to anyone else). -->
              <SyncStatusIcon v-if="!isEmbedded" />
              <!-- Fullscreen: multi-page navigation (Graph) sits beside the title. -->
              <div v-if="isFullscreenMode && $slots['header-nav']" class="viewer-header-nav" role="group" aria-label="Diagram pages">
                <slot name="header-nav"></slot>
              </div>
              <!-- Live Agent Link — Fullscreen toolbar link-status chip (Track H
                   design contract): names the bound diagram + token TTL. Shown
                   only in Fullscreen once a session exists; the inline collapsed
                   macro keeps its LiveBadge (above) untouched. -->
              <LinkStatusChip
                v-if="showAgentLinkChip"
                :state="agentLinkState"
                :diagram-title="title"
                :expires-at="agentLinkExpiresAt"
              />
            </div>
            <div v-if="!isLoadFailed" class="viewer-top-actions">
              <!-- Inline Refined toggle (staged header): one pressed/unpressed
                   button instead of Fullscreen's two-segment switch. Same
                   availability gate. Stays visible at rest while pressed. -->
              <button v-if="showInlineRefined && !headerSpilled.includes('refined')" type="button" class="viewer-refined-toggle"
                :class="{ 'viewer-refined-toggle--pressed': magicActive }"
                data-testid="magic-toggle" aria-label="Refined layout"
                :disabled="!magicActive && (!diagram?.magic || magicPending)"
                :title="magicActive ? 'Layout refined with AI. Click to show original layout' : 'Show refined layout'"
                :aria-pressed="magicActive ? 'true' : 'false'" :aria-busy="magicPending ? 'true' : 'false'"
                @click="toggleMagic('manual')">
                <svg xmlns="http://www.w3.org/2000/svg" class="viewer-magic-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="m4.5 19.5 11-11 2 2-11 11a1.4 1.4 0 0 1-2-2Z" />
                  <path d="m18 2 .55 1.75L20.3 4.3l-1.75.55L18 6.6l-.55-1.75-1.75-.55 1.75-.55L18 2ZM21 10l.35 1.15L22.5 11.5l-1.15.35L21 13l-.35-1.15-1.15-.35 1.15-.35L21 10Z" />
                </svg>
                <span class="viewer-btn-label">Refined</span>
              </button>
              <!-- Inline: multi-page navigation (Graph) — always visible, not hover-gated. -->
              <div v-if="!isFullscreenMode && $slots['header-nav']" class="viewer-header-nav" role="group" aria-label="Diagram pages">
                <slot name="header-nav"></slot>
              </div>
              <slot name="viewer-actions"></slot>
              <div v-if="isFullscreenMode && diagramType === 'mermaid' && (magicAvailable || magicActive)" class="viewer-version-switch" role="group" aria-label="Diagram version">
                <button type="button" class="viewer-version-option viewer-version-magic"
                  :class="{ 'viewer-version-option--selected': magicActive, 'viewer-version-magic--available': magicAvailable && !magicActive }"
                  data-testid="magic-toggle" :disabled="!magicActive && (!diagram?.magic || magicPending)"
                  :title="magicActive || magicAvailable ? 'Layout refined with AI.' : 'Refined layout is unavailable for the current diagram'"
                  :aria-pressed="magicActive ? 'true' : 'false'" :aria-busy="magicPending ? 'true' : 'false'"
                  @click="!magicActive && toggleMagic('manual')">
                  <svg xmlns="http://www.w3.org/2000/svg" class="viewer-magic-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="m4.5 19.5 11-11 2 2-11 11a1.4 1.4 0 0 1-2-2Z" />
                    <path d="m18 2 .55 1.75L20.3 4.3l-1.75.55L18 6.6l-.55-1.75-1.75-.55 1.75-.55L18 2ZM21 10l.35 1.15L22.5 11.5l-1.15.35L21 13l-.35-1.15-1.15-.35 1.15-.35L21 10Z" />
                  </svg>
                  <span>Refined<span class="viewer-version-long"> layout</span></span>
                </button>
                <button type="button" class="viewer-version-option"
                  :class="{ 'viewer-version-option--selected': !magicActive }" data-testid="original-toggle"
                  :aria-pressed="!magicActive ? 'true' : 'false'" title="Show original layout"
                  @click="magicActive && toggleMagic('manual')">Original<span class="viewer-version-long"> layout</span></button>
              </div>
              <span v-if="isFullscreenMode && diagramType === 'mermaid' && (magicAvailable || magicActive)" class="viewer-header-sep" aria-hidden="true"></span>
              <span :ref="setZoomHeaderTarget" class="viewer-header-zoom" :class="{ 'viewer-header-zoom--spilled': headerSpilled.includes('zoom') }"></span>
              <!-- View Source (#333): visible to ALL viewers, including users without
                   edit permission. Text types only (sequence / mermaid / plantuml / markdown / openapi). -->
              <button
                v-if="showViewSource"
                type="button"
                class="viewer-btn-ghost viewer-act-source"
                aria-label="Source"
                title="View source"
                data-testid="view-source-btn"
                :aria-expanded="showSourcePanel ? 'true' : 'false'"
                @click="toggleViewSource"
              >
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="viewer-icon" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M17.25 6.75 22.5 12l-5.25 5.25m-10.5 0L1.5 12l5.25-5.25m7.5-3-4.5 16.5" />
                </svg>
                <span class="viewer-btn-label">Source</span>
              </button>
              <!-- Fullscreen: the actions the inline macro keeps in More are
                   header buttons here (labels by viewport width, see CSS). -->
              <template v-if="isFullscreenMode">
                <button v-for="action in fullscreenHeaderActions" :key="action.id" type="button"
                  class="viewer-btn-ghost viewer-fs-act" :class="`viewer-fs-act--${action.id}`"
                  :aria-label="action.label" :title="action.label" @click="onFullscreenHeaderAction(action.id)">
                  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="viewer-icon" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" :d="action.icon" />
                  </svg>
                  <span class="viewer-btn-label">{{ action.label }}</span>
                </button>
              </template>
              <!-- Connect MCP (every diagram type) sits after Source,
                   inline and in fullscreen, and opens
                   ConnectMcpDialog with the headless MCP setup and a prompt
                   naming this diagram. Inline it is labelled "Use with AI" at stage 0,
                   icon-only from stage 1, and stage 3 moves it into More; it
                   reveals on hover like the rest of the header, except for
                   people who can edit the page (pinned, visible at rest).
                   Fullscreen always labels it. Tooltip "Connect an AI agent
                   (MCP)", accessible name "Connect MCP". -->
              <!-- For a signed-in viewer it renders at the right end of the
                   row instead (connectMcpAtEnd): pinned, visible at rest
                   while its neighbours are hidden, it would otherwise float
                   mid-row. The edit answer is not known at first paint, so
                   the place is taken from the start and only the pin waits
                   for the answer: nothing moves under a click (#1608 F3).
                   Moved in the DOM, not with CSS order, so Tab still follows
                   what is seen. Anonymous viewers keep the mid-row place. -->
              <button
                v-if="showAgentLinkConnect && !connectMcpAtEnd"
                v-bind="connectMcpButtonAttrs"
                @click="openConnectMcpDialog('toolbar')"
              >
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="viewer-icon" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" :d="connectMcpIcon" />
                </svg>
                <span class="viewer-btn-label">{{ connectMcpLabel }}</span>
              </button>
              <span v-if="showViewSource && !isFullscreenMode" class="viewer-header-sep viewer-act-sep" aria-hidden="true"></span>
              <OverflowMenu v-if="!leaveInMoreSlot" ref="moreMenu" class="viewer-act-more" trigger-label="More" menu-label="More actions"
                @opened="onMoreMenuOpened" @closed="moreMenuOpen = false">
                <template #default="{ close }">
                  <!-- Lead items from the diagram-type wrapper (the Mermaid
                       relationship-highlights switch, design "Viewer Header
                       Highlight Analysis" 1e), then the standard entries. The
                       slot receives close() so an item can shut the menu. -->
                  <!-- When controls moved into More they lead, and the slot sits
                       at the 'type-items' entry after them (#1600 round 4, A4). -->
                  <template v-if="$slots['viewer-more-menu-start'] && !moreMenuEntries.includes('type-items')">
                    <slot name="viewer-more-menu-start" :close="close"></slot>
                    <div role="separator" class="overflow-menu-separator"></div>
                  </template>
                  <template v-for="(item, index) in moreMenuEntries" :key="`${item}-${index}`">
                    <div v-if="item === 'separator'" role="separator" class="overflow-menu-separator"></div>
                    <template v-else-if="item === 'type-items'">
                      <template v-if="$slots['viewer-more-menu-start']">
                        <slot name="viewer-more-menu-start" :close="close"></slot>
                        <div role="separator" class="overflow-menu-separator"></div>
                      </template>
                    </template>
                    <button
                      v-else
                      type="button"
                      :role="item === 'refined' ? 'menuitemcheckbox' : 'menuitem'"
                      :aria-checked="item === 'refined' ? (magicActive ? 'true' : 'false') : null"
                      tabindex="-1"
                      class="overflow-menu-item"
                      :data-testid="`more-menu-${item}`"
                      :disabled="moreMenuItemDisabled(item)"
                      @click="onMoreMenuSelect(item, close)"
                    >
                      <span class="overflow-menu-item-icon">
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                          <path :d="moreMenuMeta[item].icon" />
                        </svg>
                      </span>
                      <span>{{ moreMenuItemLabel(item) }}</span>
                      <!-- Refined keeps its pressed state as a check mark (#1600). -->
                      <svg v-if="item === 'refined' && magicActive" class="overflow-menu-item-check" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="m4.5 12.75 6 6 9-13.5" />
                      </svg>
                    </button>
                  </template>
                </template>
              </OverflowMenu>
              <!-- Also disabled while a title rename PUT is in flight: the modal would boot on the pre-rename body and its later save would reinstate the old title. -->
              <button v-if="showEdit && !isFullscreenMode && !headerSpilled.includes('edit')" :disabled="editPending || !!editDisabledReason || isSavingRename" :title="editDisabledReason || 'Edit'" @click="edit" aria-label="Edit" :aria-hidden="editPending ? 'true' : undefined" :tabindex="editPending ? -1 : undefined" class="viewer-btn-ghost viewer-act-edit" :class="{ 'viewer-act-edit--pinned': diagram?.titleDraftPristine, 'viewer-act-edit--pending': editPending }">
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="viewer-icon">
                  <path stroke-linecap="round" stroke-linejoin="round" d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0 1 15.75 21H5.25A2.25 2.25 0 0 1 3 18.75V8.25A2.25 2.25 0 0 1 5.25 6H10" />
                </svg>
                <span class="viewer-btn-label">Edit</span>
              </button>
              <button v-if="!isFullscreenMode && !headerSpilled.includes('fullscreen')" @click="fullscreen" aria-label="Fullscreen" title="Fullscreen" class="viewer-btn-primary viewer-act-fullscreen">
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="viewer-icon">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M3.75 3.75v4.5m0-4.5h4.5m-4.5 0L9 9M3.75 20.25v-4.5m0 4.5h4.5m-4.5 0L9 15M20.25 3.75h-4.5m4.5 0v4.5m0-4.5L15 9m5.25 11.25h-4.5m4.5 0v-4.5m0 4.5L15 15" />
                </svg>
                <span class="viewer-btn-label">Fullscreen</span>
              </button>
              <button
                v-if="showAgentLinkConnect && connectMcpAtEnd"
                v-bind="connectMcpButtonAttrs"
                @click="openConnectMcpDialog('toolbar')"
              >
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="viewer-icon" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" :d="connectMcpIcon" />
                </svg>
                <span class="viewer-btn-label">{{ connectMcpLabel }}</span>
              </button>
              <!-- Diagram comments (Figma 07.10): last in the row, visible at
                   rest, fixed width; the title truncates first. -->
              <DiagramCommentEntry v-if="commentEntry && (!headerSpilled.includes('comment') || leaveInMoreSlot)" :store="commentEntry" :compact="headerStage >= 2" :hide-count="leaveInMoreSlot" class="viewer-act-comment" @ready="scheduleHeaderLayout" />
            </div>
          </div>

          <!-- Inline layout survey (staged header): the Fullscreen disclosure's
               question, under the same feedback-generation gate. Retires a few
               seconds after a vote; a stored vote keeps it hidden. -->
          <div v-if="showInlineMagicSurvey" class="magic-layout-feedback magic-inline-survey" role="group" aria-label="Which layout do you prefer?" data-testid="magic-layout-feedback">
            <span>Which layout do you prefer?</span>
            <div class="magic-inline-survey-options">
              <button v-for="option in [{ value: 'magic', label: 'Refined' }, { value: 'original', label: 'Original' }, { value: 'no_preference', label: 'No preference' }]" :key="option.value" type="button"
                :aria-pressed="magicLayoutFeedback === option.value ? 'true' : 'false'"
                @click="selectMagicLayoutFeedback(option.value)">{{ option.label }}</button>
            </div>
            <span v-if="magicFeedbackThanked" class="magic-inline-survey-thanks" role="status" aria-live="polite">Thanks for sharing. You can change this anytime.</span>
          </div>

          <div v-if="magicFeedback" class="magic-feedback" role="status" aria-live="polite" data-testid="magic-feedback">{{ magicFeedback }}</div>
          <div v-if="isFullscreenMode && magicFeedbackGeneration && (magicActive || magicAvailable)" class="magic-disclosure" data-testid="magic-disclosure">
            <span v-if="magicActive">Same content, refined layout.</span>
            <div class="magic-layout-feedback" role="group" aria-label="Which layout do you prefer?" data-testid="magic-layout-feedback">
              <span>Which layout do you prefer?</span>
              <button v-for="option in [{ value: 'magic', label: 'Refined' }, { value: 'original', label: 'Original' }, { value: 'no_preference', label: 'No preference' }]" :key="option.value" type="button"
                :aria-pressed="magicLayoutFeedback === option.value ? 'true' : 'false'"
                @click="selectMagicLayoutFeedback(option.value)">{{ option.label }}</button>
              <span v-if="magicFeedbackThanked" role="status" aria-live="polite">Thanks for sharing. You can change this anytime.</span>
            </div>
          </div>

          <!--
            ZEN-1170 Defect 2b recovery banner. Always-visible, accessible
            explanation of how to actually edit the macro when its
            customContentId is dead. Sits above the canvas so it's noticed
            even by users who skip the disabled Edit button.
          -->
          <div
            v-if="diagram.recoveredFromOrphan"
            class="viewer-recovered-banner"
            role="status"
            data-testid="recovered-banner"
          >
            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="viewer-recovered-banner-icon" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" d="m11.25 11.25.041-.02a.75.75 0 0 1 1.063.852l-.708 2.836a.75.75 0 0 0 1.063.853l.041-.021M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9-3.75h.008v.008H12V8.25Z" />
            </svg>
            <span>
              Recovered from backup.
              <span class="viewer-recovered-banner-hint">To save changes, open page editor → edit this macro.</span>
            </span>
          </div>


          <!-- Canvas -->
          <div class="viewer-canvas" :class="{'viewer-canvas--license-notice': showLicenseNotice}">
            <div v-if="isLoadFailed" class="viewer-load-failed" role="alert" data-testid="load-failed-generic">
              <div class="viewer-lf-icon-wrap">
                <svg v-if="hasRetryableFailure" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.6" stroke="currentColor" class="viewer-lf-icon" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M3.98 8.223A10.477 10.477 0 0 0 1.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0 1 12 4.5c4.756 0 8.773 3.162 10.065 7.498a10.522 10.522 0 0 1-4.293 5.774M6.228 6.228 3 3m3.228 3.228 3.65 3.65m7.894 7.894L21 21m-3.228-3.228-3.65-3.65m0 0a3 3 0 1 0-4.243-4.243m4.242 4.242L9.88 9.88" />
                </svg>
                <svg v-else xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.6" stroke="currentColor" class="viewer-lf-icon" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M13.19 8.688a4.5 4.5 0 0 1 1.242 7.244l-1.5 1.5M10.81 15.31a4.5 4.5 0 0 1-1.242-7.244l1.5-1.5M3 3l18 18" />
                </svg>
              </div>

              <h3 class="viewer-lf-heading">
                This diagram isn't available
              </h3>

              <p class="viewer-lf-body">
                <template v-if="retryOffered">
                  Confluence couldn't load this diagram just now. Try again.
                </template>
                <template v-else-if="failureReason === 'log_in'">
                  This diagram may be stored on another page or site.
                  Log in to Confluence, then open this page again.
                </template>
                <template v-else-if="failureReason === 'ask_author'">
                  This diagram may be stored on another page or site.
                  Ask the author of this page to check it.
                </template>
                <template v-else>
                  This diagram may be stored on another page or site.
                  Contact support; the details we need are included.
                </template>
              </p>

              <div class="viewer-lf-actions">
                <button v-if="retryOffered" type="button" class="viewer-lf-btn-primary" data-testid="load-failed-retry" @click="retry">
                  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" width="14" height="14" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99"/></svg>
                  Try again
                </button>
                <button
                  type="button"
                  :class="retryOffered ? 'viewer-lf-btn-secondary' : 'viewer-lf-btn-primary'"
                  data-testid="load-failed-support-link"
                  @click="contactSupport"
                >
                  <svg v-if="!retryOffered" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" width="14" height="14" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M13.5 6H5.25A2.25 2.25 0 0 0 3 8.25v10.5A2.25 2.25 0 0 0 5.25 21h10.5A2.25 2.25 0 0 0 18 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25"/></svg>
                  Contact support
                </button>
                <button v-if="retryAfterNotFound" type="button" class="viewer-lf-btn-secondary" data-testid="load-failed-retry" @click="retry">
                  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" width="14" height="14" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99"/></svg>
                  Try again
                </button>
              </div>
            </div>
            <div v-else class="screen-capture-content" ref="captureNode" :class="{'w-full': isWide, 'screen-capture-content--uncapped': fullscreenUncappedDiagram}">
              <DiagramViewport v-if="magicActive" ref="magicViewport" macro-type="mermaid"
                label="Refined layout" content-class="mermaid-diagram flex justify-center" :html="magicSvg" />
              <slot v-else></slot>
            </div>
            <!-- Full variant, license explicitly inactive, flag on. Sibling of
                 the capture node on purpose: exports never contain it. -->
            <LicenseWatermark v-if="showLicenseNotice && licenseNoticeBasis !== 'lite_licence_inactive'" v-bind="licenseWatermarkText" />
            <!-- Canvas overlay anchor: a zero-height block between the diagram
                 and the footer row. Slot content (the Mermaid highlight feedback
                 pill) positions itself against this box, so it floats over the
                 diagram's bottom edge, stays above the byline row, and is never inside captureNode's export clone. Only
                 mounted when a parent fills the slot, so other diagram types'
                 DOM is unchanged. -->
            <div v-if="!isLoadFailed && $slots['viewer-canvas-overlay']" class="viewer-canvas-overlay">
              <slot name="viewer-canvas-overlay"></slot>
            </div>
            <div
              v-if="!isLoadFailed && diagramAttribution"
              class="viewer-footer-row"
            >
              <DiagramAttributionFooter
                ref="attributionFooter"
                :attribution="diagramAttribution"
                :macro-type="diagramType"
                :ready="viewerLoadState === 'ready'"
                :drawn="diagramDrawn"
                :diagram-host="getCaptureNode"
                @history="showContentVersions('attribution_list')"
              />
            </div>
            <!-- Inline macro only. Fullscreen opens from the inline macro, where
                 the reader has already seen this strip; there the watermark
                 alone carries the message. -->
            <LicenseNoticeStrip
              v-if="showLicenseNotice && !isFullscreenMode"
              surface="viewer"
              :macro-type="diagramType ?? 'none'"
              :basis="licenseNoticeBasis"
              :count="siteNotice?.count"
              :limit="siteNotice?.limit"
              :stage="siteNotice?.stage"
              :predicted-uninstall="liteLicenceNotice?.predictedUninstall"
              @dismiss="dismissLiteLicenceNotice"
            />
            <!-- Onboarding funnel "second diagram" prompt — build-time-gated,
                 defaults OFF (VITE_SECOND_DIAGRAM_PROMPT_ENABLED in
                 vite.config.mjs). See SecondDiagramPrompt.vue for the full
                 display-condition contract. -->
            <SecondDiagramPrompt
              v-if="!isLoadFailed"
              :attribution="diagramAttribution"
              :macro-type="diagramType"
              :ready="viewerLoadState === 'ready'"
              :current-account-id="currentAccountId"
            />

            <!-- Live Agent Link perceived-latency overlay (charter §6 Track F).
                 Mounted for the MVP diagram types; renders nothing internally
                 while idle. Shows
                 on BOTH surfaces (inline + Fullscreen) because both render this
                 .viewer-canvas — Fullscreen mirrors the state via the handoff. -->
            <ThinkingOverlay v-if="showAgentLinkThinking" :state="agentLinkThinking" />


          </div>
        </div>
        <slot name="viewer-sidebar"></slot>
        <!-- Diagram comments (#1047, panel D): the list teleports in here, and
             the diagram re-fits to the remaining width. Empty otherwise. -->
        <div v-if="!isFullscreenMode" id="zenuml-comments-sidebar" class="viewer-comments-sidebar"></div>
        <!-- Fullscreen Connect rail (design §5.1, §9) — only mounted when the
             relay sessions are on, the diagram type is MVP-supported, and we're actually
             in the Fullscreen modal. See connectToAgent()'s comment: this
             panel is driven by ITS OWN useAgentLinkSession() instance
             (a fresh Vue app boot inside the Fullscreen modal's iframe). -->
        <aside
          v-if="showAgentLinkPanel"
          class="agent-link-rail"
          :class="{'agent-link-rail--collapsed': !agentLinkRailReserved}"
          data-testid="agent-link-fullscreen-rail"
        >
          <ConnectPanel
            :state="agentLinkState"
            :token="agentLinkToken"
            :activity-feed="agentLinkActivityFeed"
            :thinking="agentLinkThinking"
            :diagram-title="title"
            :expires-at="agentLinkExpiresAt"
            :last-activity-at="agentLinkLastActivityAt"
            :lock-expires-at="agentLinkLockExpiresAt"
            :at-cap="agentLinkAtCap"
            @disconnect="onAgentLinkDisconnect"
            @revoke="onAgentLinkRevoke"
            @reconnect="onAgentLinkReconnect"
          />
        </aside>
        </div>
        <ViewSourcePanel
          :visible="showSourcePanel"
          :source="viewSourceCode"
          :dsl-label="viewSourceDslLabel"
          :fullscreen="isFullscreenMode"
          @close="showSourcePanel = false"
          @copy="onViewSourceCopied"
        />
        <ConnectMcpDialog
          v-if="showAgentLinkConnect"
          :visible="showConnectMcpDialog"
          :diagram-title="title"
          :cloud-id="connectMcpTarget.cloudId"
          :page-id="connectMcpTarget.pageId"
          :content-id="connectMcpTarget.contentId"
          @close="closeConnectMcpDialog"
          @copy="onConnectMcpCopied"
          @select-client="onConnectMcpClientSelected"
          @install="onConnectMcpInstall"
        />
        <!-- MCP promo, Fullscreen: a dismissible corner card (Figma "ZenUML –
             MCP promo mockups" #1). Display rules in mcpPromo.ts. -->
        <McpPromoCard
          v-if="showFullscreenMcpCard"
          class="viewer-mcp-promo-card"
          title="Draw diagrams from your AI tools"
          body="Create and update diagrams from Claude, Cursor or VS Code — using your code as the source."
          @cta="onMcpPromoCta('fullscreen_card')"
          @dismiss="onMcpPromoDismiss('fullscreen_card')"
        />
      </div>
    </template>

  <ExportModal
    ref="exportModal"
    :visible="showExportModal"
    :capture-ready="!isExportEntryModal || exportPreviewReady"
    :macro-type="diagramType"
    :capture-node-getter="getCaptureNode"
    :diagram-source="viewSourceCode"
    :diagram-title="title"
    :surface="isFullscreenMode ? 'fullscreen' : 'viewer'"
    @close="onExportModalClose"
  />
  <VersionActions v-if="versionsRequest && diagram?.id" :key="versionsRequest"
    :content-id="String(diagram.id)" :in-place="isFullscreenMode"
    :read-only="!!(hideEdit || isEmbedded || editDisabledReason || isLoadFailed || !currentAccountId)"
    :link-base="versionLinkBase" :initial="initialVersion" @done="versionsRequest = 0; initialVersion = undefined" />
</div>
</template>

<script>
import { historyLinkBase, linkedVersion } from '@/features/diagramLink/versionLink';
import {trackEvent} from "@/utils/window";
import { trackAnalyticsEvent, trackAnalyticsEventBeforeUnload } from "@/utils/analytics/trackAnalyticsEvent";

import { computed, defineAsyncComponent, markRaw } from 'vue'
import { VIEWER_ZOOM_HEADER } from '@/utils/viewport/headerZoom'
import {mapState, mapGetters} from "vuex";
import EventBus from '@/EventBus'
import { viewerView } from '@/features/diagramComments/viewerView'
import { headerComments, commentModeHint, commentModeHintShort, pickCommentHintForm, HINT_ICON_WIDTH } from '@/features/diagramComments/headerEntry'
import CursorArrowRaysIcon from '@heroicons/vue/24/outline/CursorArrowRaysIcon'
import Debug from '@/components/Debug/Debug.vue'
import globals from '@/model/globals';
import {DataSource, DiagramType} from "@/model/Diagram/Diagram";
import { getCodeFromDiagram, getStoreUpdateAction } from "@/model/Diagram/DiagramTypeConfig";
import ExportModal from '@/components/ExportModal/ExportModal.vue'
import OverflowMenu from '@/components/Viewer/OverflowMenu.vue'
import ViewSourcePanel from '@/components/Viewer/ViewSourcePanel.vue'
import { toast } from '@/utils/toast'
import { buildAndDownloadDebugBundle, debugBundleDownloadedProps } from '@/services/debugBundle'
import ConnectMcpDialog from '@/components/AgentLink/ConnectMcpDialog.vue'
import McpPromoCard from '@/components/AgentLink/McpPromoCard.vue'
import { createMcpPromoState } from '@/composables/agentLink/mcpPromo'
import { RELAY_SESSIONS_ENABLED, rememberedMcpClient } from '@/composables/agentLink/connectInstructions'
import { createConnectMcpShownRecord, mcpButtonShownSample } from '@/composables/agentLink/connectMcpShown'
import { cachedPageEditPermission, canEditPage, canEditPageCached, NO_PAGE_EDIT_PERMISSION_MESSAGE } from '@/features/titleDraft/canEdit'
const EDIT_HOLD_MS = 1_500
import ConnectPanel from '@/components/AgentLink/ConnectPanel.vue'
import LinkStatusChip from '@/components/AgentLink/LinkStatusChip.vue'
import LiveBadge from '@/components/AgentLink/LiveBadge.vue'
import SyncStatusIcon from '@/components/SyncStatus/SyncStatusIcon.vue'
import ThinkingOverlay from '@/components/AgentLink/ThinkingOverlay.vue'
import { useAgentLinkSession } from '@/composables/agentLink/useAgentLinkSession'
import { createBridgeOps, createUnwiredBridgeOps } from '@/composables/agentLink/bridgeOps'
import { createForgeAgentLinkBridge } from '@/composables/agentLink/forgeBridge'
import { readSession, readAnySession } from '@/composables/agentLink/sessionHandoff'
import { isNoLicenseNoticeEnabled } from '@/apis/aiTitleFeatureFlag'
import { resolveLicenseNotice as evaluateLicenseNotice, readMockLicenseInactive } from '@/features/licenseNotice/licenseNotice'
import { siteEnforcementNotice } from '@/features/licenseNotice/siteEnforcementNotice'
import { isLiteLicenceInactiveDismissed } from '@/features/liteLicenceInactive/state'
import { loadLicenseNoticeEvidence } from '@/features/licenseNotice/loadEvidence'
import { currentLicenseNoticeOccurrence } from '@/features/licenseNotice/noticeOccurrence'
import LicenseWatermark from '@/components/Viewer/LicenseWatermark.vue'
import LicenseNoticeStrip from '@/components/Viewer/LicenseNoticeStrip.vue'
import forgeGlobal, { getContext, openUrl } from '@/model/globals/forgeGlobal'
import { getClientDomain, getSpaceKey } from '@/utils/ContextParameters/ContextParameters'
import { getForgeCustomContentId } from '@/utils/viewerLoadOutcome'
import { loadFailedReason } from '@/utils/loadFailedReason'
import { loadFailedSurface } from '@/utils/loadFailedSurface'
import { getCachedContent } from '@/utils/renderCache/contentCacheStore'
import { getRenderIdentity } from '@/utils/analytics/renderIdentity'
import { readRetryMarker, startRetryMarker, settleRetryMarker, clearRetryMarker, reloadViewer } from '@/utils/loadFailedRetry'
import { deeplinkHostForProductType, buildEmbedDeeplink } from '@/utils/embedDeeplink'
import DiagramAttributionFooter from '@/components/Viewer/DiagramAttributionFooter.vue'
import { onVisibleContentPainted } from '@/utils/fullscreenReady'
import { recordSuccessfulCopyAttribution } from '@/utils/analytics/copyAttribution'
import SecondDiagramPrompt from '@/components/Viewer/SecondDiagramPrompt.vue'
import { renameDiagramTitle } from '@/utils/renameDiagramTitle'
import { isSavedRefusalTitle, visibleDiagramTitle } from '@/lib/aiTitleGuard.js'
import DiagramViewport from '@/components/Viewer/DiagramViewport.vue'
import { validateMagicArtifact } from '@/utils/magic/artifact'
import { callRemote } from '@/utils/requestUtil'
import { RemoteCallError } from '@/utils/remoteCallError'
import { magicGenerationKey, readMagicPreference, readMagicFeedback, writeMagicPreference, writeMagicFeedback } from '@/utils/magic/localPreference'
import { claimInlineMagicWriteback } from '@/utils/magic/inlineWriteback'
import { viewerAccountKind } from '@/utils/magic/viewerAccount'
import { parseMermaidFlowchart } from '@/utils/mermaid/renderMermaid'
import { normalizeMermaidWhitespace } from '@/utils/mermaid/normalizeWhitespace'
import { attachPreparedSvgHighlights } from '../../../tools/mermaid-highlights/src/mermaid-highlights.mjs'
import { controlsWidth, moreMenuItems, overflowSteps, pickHeaderRow, resolveOverflow, spillOrder } from '@/utils/viewerHeaderLayout'
import { isValidCustomContentId } from '@/utils/customContentId'
import { writeClipboard } from '@/utils/clipboard'
import { errorMessage } from '@/lib/errors.js'

const DEFAULT_TITLE = 'Untitled diagram'
// Where the click that opened an inline rename landed (rename_trigger).
// A click synthesised by Enter/Space on the focused button has detail 0.
function renameTriggerFromClick(event) {
  if (!event || typeof event.detail !== 'number') return 'unknown';
  if (event.detail === 0) return 'keyboard';
  const target = event.target;
  if (target?.closest?.('.viewer-title-pencil')) return 'pencil';
  if (target?.closest?.('.viewer-title-text')) return 'title_text';
  return 'title_edge';
}
// Inline title rename input sizing (see startRename / updateRenameWidth).
// MAX mirrors .viewer-title's max-width; CHROME is the input's horizontal
// padding (6px × 2) + border (1px × 2) plus a few px so the caret has room
// after the last glyph, added to the measured text width.
const RENAME_INPUT_MIN_WIDTH_PX = 160
const RENAME_INPUT_MAX_WIDTH_PX = 420
const RENAME_INPUT_CHROME_PX = 18
const SUPPORT_PORTAL_URL = 'https://zenuml.atlassian.net/servicedesk'

/**
 * Last-resort floor for an export-entry Fullscreen open. Every renderer now
 * reports readiness — 'diagramLoaded' from the text-DSL viewers,
 * 'viewerRenderSettled' from Graph and OpenAPI — so this fires only when a
 * renderer never reports at all (a crashed DrawIO boot, a SwaggerUI throw).
 * Long enough that a slow-but-working render reports first: DrawIO's own boot
 * measured ~6s on production (MEMORY reference_graph_macro_load_anatomy).
 */
const EXPORT_AUTO_OPEN_FALLBACK_MS = 15000;

// How long the inline layout survey keeps its thank-you before retiring.
const INLINE_SURVEY_THANKS_MS = 4000;

// Header More-menu / Fullscreen header actions. Icon paths are the ones the
// removed bottom pill and the staged-header prototype use, verbatim.
const ICON_PATHS = {
  code: 'M17.25 6.75 22.5 12l-5.25 5.25m-10.5 0L1.5 12l5.25-5.25m7.5-3-4.5 16.5',
  spark: 'M9.813 15.904 9 18.75l-.813-2.846a4.5 4.5 0 0 0-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 0 0 3.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 0 0 3.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 0 0-3.09 3.09ZM18.259 8.715 18 9.75l-.259-1.035a3.375 3.375 0 0 0-2.456-2.456L14.25 6l1.035-.259a3.375 3.375 0 0 0 2.456-2.456L18 2.25l.259 1.035a3.375 3.375 0 0 0 2.456 2.456L21.75 6l-1.035.259a3.375 3.375 0 0 0-2.456 2.456ZM16.894 20.567 16.5 21.75l-.394-1.183a2.25 2.25 0 0 0-1.423-1.423L13.5 18.75l1.183-.394a2.25 2.25 0 0 0 1.423-1.423l.394-1.183.394 1.183a2.25 2.25 0 0 0 1.423 1.423l1.183.394-1.183.394a2.25 2.25 0 0 0-1.423 1.423Z',
  share: 'M7.217 10.907a2.25 2.25 0 1 0 0 2.186m0-2.186c.18.324.283.696.283 1.093s-.103.77-.283 1.093m0-2.186 9.566-5.314m-9.566 7.5 9.566 5.314m0 0a2.25 2.25 0 1 0 3.933 2.185 2.25 2.25 0 0 0-3.933-2.185Zm0-12.814a2.25 2.25 0 1 0 3.933-2.185 2.25 2.25 0 0 0-3.933 2.185Z',
  download: 'M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5M16.5 12 12 16.5m0 0L7.5 12m4.5 4.5V3',
  clock: 'M12 6v6h4.5m4.5 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  link: 'M13.19 8.688a4.5 4.5 0 0 1 1.242 7.244l-4.5 4.5a4.5 4.5 0 0 1-6.364-6.364l1.757-1.757m13.35-.622 1.757-1.757a4.5 4.5 0 0 0-6.364-6.364l-4.5 4.5a4.5 4.5 0 0 0 1.242 7.244',
  // Official Model Context Protocol mark, as its three stroke centerlines
  // scaled to this 24px grid so it takes the same stroke weight as the rest.
  mcp: 'M2.05 11.25L11.49 1.81C12.79 0.51 14.91 0.51 16.21 1.81C17.51 3.11 17.51 5.23 16.21 6.53L9.08 13.66M9.18 13.56L16.21 6.53C17.51 5.23 19.63 5.23 20.93 6.53L20.98 6.58C22.28 7.88 22.28 10 20.98 11.3L12.44 19.84C12.01 20.27 12.01 20.98 12.44 21.41L14.19 23.17M13.85 4.17L6.87 11.15C5.56 12.46 5.56 14.57 6.87 15.87C8.17 17.18 10.28 17.18 11.59 15.87L18.57 8.89',
  // heroicons 24/outline chat-bubble-left-right, as in DiagramCommentEntry.
  comment: 'M20.25 8.511c.884.284 1.5 1.128 1.5 2.097v4.286c0 1.136-.847 2.1-1.98 2.193-.34.027-.68.052-1.02.072v3.091l-3-3c-1.354 0-2.694-.055-4.02-.163a2.115 2.115 0 0 1-.825-.242m9.345-8.334a2.126 2.126 0 0 0-.476-.095 48.64 48.64 0 0 0-8.048 0c-1.131.094-1.976 1.057-1.976 2.192v4.286c0 .837.46 1.58 1.155 1.951m9.345-8.334V6.637c0-1.621-1.152-3.026-2.76-3.235A48.455 48.455 0 0 0 11.25 3c-2.115 0-4.198.137-6.24.402-1.608.209-2.76 1.614-2.76 3.235v6.226c0 1.621 1.152 3.026 2.76 3.235.577.075 1.157.14 1.74.194V21l4.155-4.155',
  bug: 'M9 4.5a3 3 0 0 1 6 0M5 8h14M7 8v6a5 5 0 0 0 10 0V8M4 11h3M17 11h3M5 17l-1.5 2M19 17l1.5 2M12 14v6m0 0-2.25-2.25M12 20l2.25-2.25',
};
const MORE_MENU_META = {
  'comment': { label: 'Comment', icon: ICON_PATHS.comment },
  // Spilled from an overflowing row (#1600); same icons as their buttons.
  'refined': { label: 'Refined', icon: 'm4.5 19.5 11-11 2 2-11 11a1.4 1.4 0 0 1-2-2Z M18 2l.55 1.75L20.3 4.3l-1.75.55L18 6.6l-.55-1.75-1.75-.55 1.75-.55L18 2ZM21 10l.35 1.15L22.5 11.5l-1.15.35L21 13l-.35-1.15-1.15-.35 1.15-.35L21 10Z' },
  'edit': { label: 'Edit', icon: 'm16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0 1 15.75 21H5.25A2.25 2.25 0 0 1 3 18.75V8.25A2.25 2.25 0 0 1 5.25 6H10' },
  'fullscreen': { label: 'Fullscreen', icon: 'M3.75 3.75v4.5m0-4.5h4.5m-4.5 0L9 9M3.75 20.25v-4.5m0 4.5h4.5m-4.5 0L9 15M20.25 3.75h-4.5m4.5 0v4.5m0-4.5L15 9m5.25 11.25h-4.5m4.5 0v-4.5m0 4.5L15 15' },
  'zoom-in': { label: 'Zoom in', icon: 'M5 12h14M12 5v14' },
  'zoom-out': { label: 'Zoom out', icon: 'M5 12h14' },
  'source': { label: 'Source', icon: ICON_PATHS.code },
  'connect-mcp': { label: 'Connect MCP', icon: ICON_PATHS.mcp },
  'copy-diagram-link': { label: 'Copy diagram link', icon: ICON_PATHS.share },
  'export-png': { label: 'Export PNG', icon: ICON_PATHS.download },
  'versions': { label: 'Version history', icon: ICON_PATHS.clock },
  'debug': { label: 'Download debug info', icon: ICON_PATHS.bug },
};

export default {
  name: "GenericViewer",
  // hideEdit: callers that render a reference to content they shouldn't edit
  // in place (e.g. the AsyncAPI embed macro) suppress the Edit pencil entirely.
  // Editing the source happens at the origin; re-targeting which doc is
  // embedded is a page-editor (macro-config) operation.
  props: {
    wide: Boolean,
    hideHeader: Boolean,
    hideEdit: Boolean,
    relationshipHighlights: { type: Boolean, default: false },
  },
  emits: ['capture-mode-change', 'magic-highlight-ready', 'magic-highlight-used'],
  data: () => ({
    versionsRequest: 0,
    initialVersion: undefined,
    zoomHeaderTarget: null,
    isHovering: false,
    // Staged header (see updateHeaderStage): collapse stage 0-3 of the inline
    // header, and what besides hover keeps its actions revealed.
    headerStage: 0,
    // Controls (spillOrder) moved into More because the row overflows the
    // frame even at the last stage (#1600).
    headerSpill: 0,
    // Measured width of the inline zoom buttons; 0 when the type has none.
    headerZoomWidth: 0,
    // Width the title gets at that stage. It caps the title, because on a
    // fit-content frame an uncapped nowrap title is the header's min-content
    // and would widen the card past the page column.
    headerTitleSpace: null,
    // Comment mode: which hint form fits the header (full, short, icon + Esc).
    commentHintForm: 'full',
    headerFocusWithin: false,
    moreMenuOpen: false,
    // The renderer has painted and the diagram is on screen.
    diagramDrawn: false,
    showExportModal: false,
    // Export-entry auto-open bookkeeping (see mounted / openExportOnce).
    exportAutoOpened: false,
    exportAutoOpenTimer: null,
    exportPreviewReady: false,
    showSourcePanel: false,
    isDownloadingDebug: false,
    // Connect MCP dialog (ConnectMcpDialog.vue) — inline only.
    showConnectMcpDialog: false,
    // Where the open dialog was opened from (AgentLinkMcpButtonPlacement), so
    // every dialog event carries the same placement as its opened row.
    connectMcpOpenPlacement: null,
    // MCP promo (mcpPromo.ts): the shared state, whether it allowed a promo
    // when the flag resolved, and whether this mount has since hidden it
    // (dismissed, CTA clicked, or the viewer copied from the dialog).
    mcpPromoState: null,
    mcpPromoAllowed: false,
    mcpPromoHidden: false,
    mcpPromoShownTracked: false,
    // Per-viewer daily dedupe for agent_link_mcp_button_shown
    // (connectMcpShown.ts); null until mounted() has the viewer's identity.
    connectMcpShownRecord: null,
    // Button test, treatment arm: can this person edit the page? null until
    // Confluence answers (or for the control arm, which never asks).
    // Page edit permission (canEdit.ts): null while pending, then 'yes' | 'no' | 'unknown'.
    pageEditPermission: null,
    // The end place taken before the edit answer (connectMcpAtEnd).
    connectMcpEndReserved: false,
    connectMcpShownTracked: false,
    // Set on unmount so a shown event still waiting for the header layout
    // is dropped instead of reporting a viewer that no longer exists.
    connectMcpUnmounted: false,
    connectMcpOpenedAt: 0,
    // The client tab showing in the dialog, for its analytics rows.
    connectMcpClient: 'claude_code',
    // Full variant 'no active license' notice; resolved off the render path.
    licenseNoticeActive: false,
    // Lite per-site enforcement: { count, limit, stage } while the notice shows.
    siteNotice: null,
    // Lite licence inactive (item 236): { predictedUninstall } while the notice shows.
    liteLicenceNotice: null,
    licenseNoticeBasis: null,
    licenseNoticeRequestId: 0,
    licenseNoticeExpiryTimer: null,
    agentLinkSession: null,
    loadFailedTelemetryEmitted: false,
    // Onboarding funnel "second diagram" prompt (SecondDiagramPrompt.vue):
    // the current viewer's Forge accountId, resolved once in mounted() so
    // the prompt's author-match check needs no extra context round-trip of
    // its own. null until resolved / on any resolve failure — the prompt
    // fails closed (no accountId, no match, no render).
    currentAccountId: window.forgeGlobal?.forgeContext?.accountId ?? null,
    // True once the Forge context answered, so a missing accountId means an
    // anonymous viewer rather than "not known yet".
    accountResolved: false,
    // M3: Edit waits for the page edit answer at most this long, then shows.
    editHoldExpired: false,
    // This load's permission request while it is pending (see afterPageEditAnswer).
    pageEditAnswer: null,
    retryOutcomeEmitted: false,
    // Inline title rename (see the title control in the template). The draft
    // lives here, not in the store, so a cancelled or failed rename never
    // touches diagram.title — the store only changes once the PUT has landed.
    isRenaming: false,
    renameDraft: '',
    isSavingRename: false,
    renameError: false,
    renameInputWidth: 0,
    renameMinWidth: 0,
    // Analytics only (rename_trigger / had_input / had_copy on every viewer_rename_*
    // event): set when a rename opens and NOT cleared on exit, so the final
    // event of the session still carries them.
    renameTrigger: 'unknown',
    renameHadInput: false,
    renameHadCopy: false,
    magicActive: false,
    magicSvg: null,
    magicHighlightController: null,
    magicHighlightCleanup: null,
    magicPending: false,
    magicGeneration: 0,
    magicStartedAt: null,
    magicFeedback: '',
    magicAvailable: false,
    magicCloudId: null,
    magicIdentityReady: false,
    magicInitializing: false,
    magicInitializeAttempt: 0,
    magicAvailabilityReported: [],
    magicWritebackAttempts: [],
    magicDefaultReported: [],
    magicSessionChoice: null,
    magicSessionChoiceKey: null,
    magicLayoutFeedback: null,
    magicPreviousFeedback: null,
    magicFeedbackGeneration: null,
    magicFeedbackThanked: false,
    magicFeedbackPrompted: {},
    magicThanksTimer: null,
  }),
  provide() {
    return {
      [VIEWER_ZOOM_HEADER]: {
        target: computed(() => this.zoomHeaderTarget),
        fitControls: computed(() => this.isFullscreenMode),
        changed: async () => {
          await this.$nextTick();
          this.updateHeaderStage();
        },
      },
    };
  },
  components: {
    CursorArrowRaysIcon,
    // Loaded only once diagram comments have started (headerComments set).
    DiagramCommentEntry: defineAsyncComponent(() => import('@/features/diagramComments/DiagramCommentEntry.vue')),
    VersionActions: defineAsyncComponent(() => import('./VersionActions.vue')),
    SyncStatusIcon,
    Debug,
    ExportModal,
    OverflowMenu,
    DiagramViewport,
    ViewSourcePanel,
    ConnectMcpDialog,
    McpPromoCard,
    ConnectPanel,
    LinkStatusChip,
    LiveBadge,
    ThinkingOverlay,
    DiagramAttributionFooter,
    SecondDiagramPrompt,
    LicenseWatermark,
    LicenseNoticeStrip,
  },
  computed: {
    // Diagram comments in the header (Figma 07.10): null unless comments
    // started; never in Fullscreen. A read-only reader (F26, Figma 07.08) gets
    // the entry only while there are open threads: the count opens the list.
    commentEntry() {
      const entry = headerComments.value;
      if (!entry || this.isFullscreenMode) return null;
      if (!entry.canComment && entry.open.value.length === 0) return null;
      return entry;
    },
    commentHint() {
      return commentModeHint(this.commentEntry);
    },
    // N7: once the overflowing row moves the Comment entry into More, comment mode had no
    // Leave button. While placing, the active button takes More's 28px slot
    // (More then only cancels); the row keeps its width.
    leaveInMoreSlot() {
      return !!this.commentEntry?.state.placing && this.headerSpilled.includes('comment');
    },
    commentHintShort() {
      return commentModeHintShort(this.commentEntry);
    },
    commentCount() {
      return this.commentEntry ? this.commentEntry.open.value.length : 0;
    },
    ...mapState({
      diagramType: state => state.diagram.diagramType,
      diagram: state => state.diagram,
      viewerLoadState: state => state.viewerLoadState,
      loadError: state => state.loadError,
      diagramAttribution: state => state.diagramAttribution,
    }),
    ...mapGetters({isDisplayMode: 'isDisplayMode'}),
    // Inline header actions show on hover, while keyboard focus is inside the
    // macro, or while one of its menus is open (a menu must not vanish when
    // the pointer leaves for it).
    headerRevealed() {
      return this.isHovering || this.headerFocusWithin || this.moreMenuOpen;
    },
    // Same availability gate as Fullscreen's version switch.
    showInlineRefined() {
      return !this.isFullscreenMode && this.diagramType === DiagramType.Mermaid
        && (this.magicAvailable || this.magicActive);
    },
    // Same feedback-generation gate as Fullscreen's magic-disclosure; hidden
    // once this viewer has a stored vote, except while thanking for it.
    showInlineMagicSurvey() {
      return this.showInlineRefined && !!this.magicFeedbackGeneration
        && (this.magicPreviousFeedback == null || this.magicFeedbackThanked);
    },
    // Only the parts of the header whose width depends on the stage; the rest
    // (chips, Connect, slot actions, page nav) is measured as-is.
    headerModel() {
      return {
        hasSource: this.showViewSource,
        magic: this.showInlineRefined,
        pages: 0,
        hasEdit: this.showEdit && !this.isFullscreenMode,
        connectMcp: this.showAgentLinkConnect && !this.isFullscreenMode,
        connectMcpLabel: this.connectMcpLabel,
        // Flag off: no key at all, so the model and its stages stay as before.
        ...(this.commentEntry ? { comments: { count: this.commentCount, ...(this.commentEntry.canComment ? {} : { readOnly: true }) } } : {}),
        zoom: this.headerZoomWidth > 0 && !this.isFullscreenMode,
        zoomWidth: this.headerZoomWidth,
      };
    },
    // Anything that changes the header's content without resizing the viewer.
    headerLayoutSignature() {
      const { zoomWidth: _zoomWidth, ...model } = this.headerModel;
      return JSON.stringify([this.title, model, this.showAgentLinkConnect,
        this.showAgentLinkBadge, this.isEmbedded, !!this.diagram?.recoveredFromOrphan, this.isLoadFailed,
        ...(this.commentEntry ? [this.commentCount, !!this.commentHint] : [])]);
    },
    moreMenuEntries() {
      return moreMenuItems({
        stage: this.headerStage,
        hasSource: this.showViewSource,
        connectMcp: this.showAgentLinkConnect,
        isCustomContent: this.isCustomContent,
        hasDeeplinkHost: !!this.deeplinkHost,
        fullscreen: this.isFullscreenMode,
        spilled: this.headerSpilled,
      });
    },
    headerSpilled() {
      return this.isFullscreenMode ? [] : spillOrder(this.headerModel).slice(0, this.headerSpill);
    },
    moreMenuMeta() {
      return MORE_MENU_META;
    },
    // Reference and export stay together after Source and Connect MCP.
    fullscreenHeaderActions() {
      const actions = [];
      if (this.isCustomContent && this.deeplinkHost) actions.push({ id: 'diagram-link', label: 'Diagram link', icon: ICON_PATHS.share });
      actions.push({ id: 'export-png', label: 'Export PNG', icon: ICON_PATHS.download });
      return actions;
    },
    // Lite copy only; undefined props keep LicenseWatermark's Full defaults.
    licenseWatermarkText() {
      if (!this.siteNotice) return {};
      return {
        headline: 'UPGRADE REQUIRED',
        lines: [
          `${this.siteNotice.count.toLocaleString('en-US')} of ${this.siteNotice.limit.toLocaleString('en-US')} Lite diagrams in this space`,
          'Ask your Confluence admin to upgrade',
        ],
      };
    },
    showLicenseNotice() {
      return this.licenseNoticeActive && !this.isLoadFailed;
    },
    isLoadFailed() {
      return this.isDisplayMode
        && (this.viewerLoadState === 'failed_with_source'
          || this.viewerLoadState === 'failed_without_source');
    },
    hasRetryableFailure() {
      return this.viewerLoadState === 'failed_with_source';
    },
    // null for failed_without_source, which keeps its own wording.
    failureReason() {
      if (!this.hasRetryableFailure) return null;
      return loadFailedReason(this.loadError, {
        anonymous: this.accountResolved && !this.currentAccountId,
      });
    },
    retryOffered() {
      return this.failureReason === 'temporary';
    },
    // A 404 can be answered and then served again, so the reader may ask again.
    // Secondary: the words and the primary action stay those of a final answer.
    retryAfterNotFound() {
      return this.hasRetryableFailure && !this.retryOffered
        && (this.loadError?.directFetchStatus === 'not_found' || this.loadError?.httpStatus === 404);
    },
    failedCustomContentId() {
      return getForgeCustomContentId();
    },
    currentPageId() {
      return window.forgeGlobal?.forgeContext?.extension?.content?.id ?? undefined;
    },
    // Every macro on the page shares one sessionStorage (same Forge iframe
    // origin), so the retry marker is keyed on the macro's own localId. The
    // custom content id is the fallback for contexts that carry no localId.
    retryMarkerKey() {
      const ctx = window.forgeGlobal?.forgeContext ?? {};
      return String(ctx?.localId ?? this.failedCustomContentId ?? 'unknown_macro');
    },
    isFullscreenMode() {
      return window.forgeGlobal?.forgeContext?.extension?.modal?.macroMode === 'fullscreen';
    },
    // This modal was opened BY Export PNG (forgeIndex's fullscreen handler puts
    // the flag in the modal context), not by someone asking for Fullscreen.
    isExportEntryModal() {
      return this.isFullscreenMode
        && window.forgeGlobal?.forgeContext?.extension?.modal?.openExport === true;
    },
    // Mermaid-only fullscreen fix. In the fullscreen modal `wide` is false (it's
    // wired to autoResize), so the frame is .viewer-frame--auto (width: fit-content).
    // ONLY mermaid breaks there: its SVG is width:100% with no intrinsic px, so in a
    // shrink-to-fit parent it collapses to the CSS default 300px. sequence (ZenUML,
    // explicit px) and plantuml (plantuml.com svg, explicit px) wrap correctly and stay
    // centered via fit-content — forcing THEM wide would left-align them. So only widen
    // the frame for mermaid; everything else keeps its centered fit-content behavior.
    isWide() {
      return this.diagramType === DiagramType.Markdown || this.wide || (this.isFullscreenMode && this.diagramType === DiagramType.Mermaid);
    },
    isEmbedded() {
      const moduleKey = window.forgeGlobal?.forgeContext?.moduleKey || ''
      return /embed-macro/.test(moduleKey)
    },
    versionLinkBase() {
      return historyLinkBase(window.forgeGlobal?.forgeContext, String(this.diagram?.id));
    },
    linkedRevision() {
      if (!this.isDisplayMode || this.hideHeader || !this.diagram?.id || !this.isCustomContent || this.isLoadFailed) return undefined;
      return linkedVersion(window.forgeGlobal?.forgeContext, String(this.diagram.id));
    },
    isCustomContent() {
      return this.diagram.source === DataSource.CustomContent;
    },
    // Deeplink mint host for this build's variant (task 6) — static per
    // PRODUCT_TYPE, so no need to re-derive per click. undefined for asyncapi
    // (deferred) hides the Copy diagram link menu item; see embedDeeplink.ts.
    deeplinkHost() {
      return deeplinkHostForProductType(import.meta.env.PRODUCT_TYPE);
    },
    title() {
      // A title saved before PR #1053 can be model refusal text: show the default.
      const t = visibleDiagramTitle(this.diagram?.title).trim()
      return t || DEFAULT_TITLE
    },
    contentPending() {
      // #1608 F2: Graph, OpenAPI and Embed viewers mount before their content
      // arrives (bootstrapForgeViewer: 'loading', then fetch). Page nav, zoom
      // and Edit come with the content, so the row painted before it is laid
      // out again on arrival, under a More menu the user may have opened.
      // Hold the actions until the content (or its failure) is published, as
      // the sequence-family viewers do by mounting after their load.
      return this.viewerLoadState === 'loading' && !this.$store.state.diagramLoadComplete;
    },
    showEdit() {
      // Embeds are references to content owned elsewhere — no inline Edit; the
      // source is edited at its origin and re-targeting stays in the page editor.
      if (this.hideEdit) return false;
      if (this.editBlockedByPermission) return false;
      if (import.meta.env.DEV) return true;
      const isCustomContent = this.diagram.source === DataSource.CustomContent;
      // ZEN-1170 Defect 1: legacy-content-property recoveries set
      // recoveredFromOrphan=true (reusing Defect 2b's UI flag). Without
      // this clause those docs have source=ContentProperty so showEdit
      // returns false and the disabled Edit button + tooltip steering the
      // user to the page editor never appears.
      // Snapshot fallback: same surface — Edit is shown disabled with a
      // "cached copy" tooltip (see editDisabledReason).
      return isCustomContent || this.diagram.recoveredFromOrphan || this.diagram.snapshotFallback;
    },
    // Confluence said this person cannot edit the page, or the viewer is
    // anonymous. A failed or pending check does not take Edit away.
    editBlockedByPermission() {
      return this.pageEditPermission === 'no' || (this.accountResolved && !this.currentAccountId);
    },
    // No answer yet and the 1.5 s hold has not run out: Edit keeps its place
    // (so nothing moves when it appears) but is hidden and cannot be clicked.
    editPending() {
      return !!this.pageEditPermissionQuery && this.pageEditPermission === null && !this.editHoldExpired;
    },
    // What the page edit permission check needs: a known account and page,
    // on a surface that can offer Edit. Null otherwise (nothing to ask).
    pageEditPermissionQuery() {
      if (this.hideEdit || this.isFullscreenMode || !this.currentAccountId || !this.currentPageId) return null;
      return { pageId: String(this.currentPageId), accountId: this.currentAccountId };
    },
    recoveredFromOrphanMessage() {
      // Quiet status, no cause (ADR-0013 P1); the Edit refusal itself stays (E2).
      return 'Recovered copy. Save it from the page editor.';
    },
    editDisabledReason() {
      // ZEN-1170 Defect 2b / Defect 1: when the diagram was loaded via
      // any recovery path (orphan-sibling CC or legacy page content
      // property), the macro XML doesn't reference a live customContentId.
      // Our in-viewer Edit opens a modal where view.submit({config}) can't
      // persist back to the macro — saves would silently create orphans
      // (2b) or fail to migrate the macro to the current shape (1).
      // Steer the user to Confluence's page editor where the macro-config
      // surface (isConfiguring=true) can actually persist the writeback.
      if (this.diagram.recoveredFromOrphan) {
        return this.recoveredFromOrphanMessage;
      }
      // Source-snapshot fallback: live CC unreachable; showing host-page cache.
      // Place before the isCopy branch so a snapshot-restored doc always gets
      // the honest cached-copy notice (not a cross-page-copy message).
      if (this.diagram.snapshotFallback) {
        const when = this.diagram.snapshotAt ? new Date(this.diagram.snapshotAt).toLocaleDateString() : '';
        return `Recovered copy${when ? ` from ${when}` : ''}. Save it from the page editor.`;
      }
      if (!this.diagram.isCopy) return null;
      return this.diagram.copyReason === 'cross-page'
        ? 'This diagram lives on another page. Edit it there to keep both in sync.'
        // Same-page duplicates reach this disabled state via the click-time
        // Edit gate (model/editDupGate.ts): saving from the in-viewer modal
        // would fork a new custom content (saveToPlatform /
        // saveCustomContentV2 count>1) that can never be written back into the
        // macro config (#170), silently stranding the edit — so steer to the
        // page editor, the one surface where the fork can be linked.
        : 'This is one of several copies of this diagram on this page. To edit it, open the page in edit mode and edit this macro there — it will become an independent diagram.';
    },
    // Inline title rename gate. Deliberately the Edit button's predicate
    // spelled out (not `showEdit`, whose DEV shortcut would offer a rename
    // that has no custom content to write to): a permitted user, a live
    // custom content id, and none of the states that already disable Edit
    // (copy / duplicate / recovery / cached fallback). Fullscreen and embed
    // surfaces are excluded the same way Edit is — fullscreen drops the
    // action row, and an embed is a reference whose origin owns the title.
    // First rollout: the ZenUML sequence and Mermaid macros (inline page
    // view). The control and its persistence are type-agnostic; the other
    // types keep the editor as the one place to rename until it has proven
    // itself here.
    // Anonymous visitors of a public page (no accountId in the Forge context)
    // are not offered it either: the bridge PUT can only fail for them. The
    // account resolves asynchronously, so the control appears once it has.
    canRename() {
      if (this.hideEdit || this.isFullscreenMode || this.isEmbedded || this.isLoadFailed) return false;
      if (this.editBlockedByPermission || this.editPending) return false;
      if (this.diagramType !== DiagramType.Sequence && this.diagramType !== DiagramType.Mermaid) return false;
      if (!this.magicIdentityReady || !this.currentAccountId) return false;
      if (!this.isCustomContent || !this.diagram?.id) return false;
      return !this.editDisabledReason;
    },
    // Live Agent Link MVP scope (design §11/§12): agent-native DSL types only.
    // Gates the relay session (live badge, Fullscreen rail), whose macro-side
    // bridge only applies text-DSL edits. Not the Connect MCP button.
    agentLinkMvpSupported() {
      return [DiagramType.Sequence, DiagramType.Mermaid, DiagramType.PlantUml].includes(this.diagramType);
    },
    // Connect MCP (headless): every stored diagram type. The headless tools
    // read and update any type through Confluence (headlessTools.ts), so the
    // button shows on every macro — Graph, OpenAPI, AsyncAPI and Markdown
    // included, and on embed macros, whose diagramType is the embedded
    // diagram's. Only a diagram with no known type is left out.
    connectMcpSupported() {
      return !!this.diagramType && this.diagramType !== DiagramType.Unknown;
    },
    // View Source (#333): text types only. Not gated on edit permission — the
    // audience includes readers without it. OpenAPI added
    // 2026-11-18 (P4): readers opened the editor only to read the spec. The
    // panel shows the stored text unchanged (YAML or JSON). Graph (DrawIO XML)
    // and AsyncAPI (own viewer) stay out.
    showViewSource() {
      return [DiagramType.Sequence, DiagramType.Mermaid, DiagramType.PlantUml, DiagramType.Markdown, DiagramType.OpenApi].includes(this.diagramType);
    },
    // agent_link_mcp_button_shown: the button is rendered for a viewer.
    connectMcpShownEligible() {
      return this.showAgentLinkConnect
        && this.connectMcpShownRecord !== null
        && this.isDisplayMode
        && !this.hideHeader
        && !this.isLoadFailed
        && this.connectMcpPinResolved;
    },
    // The impression waits for the permission answer that decides the pin,
    // so its mcp_button_reveal says what the person actually saw.
    connectMcpPinResolved() {
      return !this.pageEditPermissionQuery || this.pageEditPermission !== null;
    },
    // Where the button sits and how it shows, for the analytics properties.
    connectMcpPlacement() {
      return !this.isFullscreenMode && this.headerStage >= 3 ? 'more_menu' : 'toolbar';
    },
    // Fullscreen headers are always visible; inline ones reveal on hover,
    // except the pinned button.
    connectMcpEffectiveReveal() {
      return this.isFullscreenMode || this.connectMcpPinned ? 'always' : 'hover';
    },
    // The 2026-11 button test ("MCP" vs "Use with AI") ended 2026-12-12
    // without a measurable difference; the owner kept "Use with AI" for all.
    connectMcpLabel() {
      return 'Use with AI';
    },
    // Shared by the button's two places in the header (see the template).
    connectMcpButtonAttrs() {
      return {
        type: 'button',
        class: ['viewer-btn-ghost', 'viewer-act-connect-mcp', { 'viewer-act-connect-mcp--pinned': this.connectMcpPinned }],
        'aria-label': 'Connect MCP',
        title: 'Connect an AI agent (MCP)',
        'data-testid': 'connect-mcp-btn',
        'aria-haspopup': 'dialog',
        'aria-expanded': this.showConnectMcpDialog ? 'true' : 'false',
      };
    },
    // Inline, for viewers who can edit the page (Confluence's answer):
    // visible at rest, like a pinned Edit.
    // Readers keep the quiet hover header.
    connectMcpPinned() {
      return this.connectMcpAtEnd && this.pageEditPermission === 'yes';
    },
    // Where a signed-in viewer's button sits: the right end of the row, from
    // the first paint, whatever the edit answer turns out to be.
    // A cached "yes" is known before the first paint; without one the end is
    // reserved until the answer comes, and kept for this load whatever it
    // is, so nothing moves.
    connectMcpAtEnd() {
      return !this.isFullscreenMode && !!this.currentAccountId
        && this.headerStage < 3 && (this.pageEditPermission === 'yes' || this.connectMcpEndReserved);
    },
    viewSourceCode() {
      return getCodeFromDiagram(this.diagram, this.diagramType) || '';
    },
    viewSourceDslLabel() {
      switch (this.diagramType) {
        case DiagramType.Markdown: return 'Markdown';
        case DiagramType.OpenApi: return 'OpenAPI';
        case DiagramType.Mermaid: return 'Mermaid';
        case DiagramType.PlantUml: return 'PlantUML';
        case DiagramType.Sequence:
        default: return 'ZenUML';
      }
    },
    // Small-macro action-area affordance — hidden once already in Fullscreen
    // (that surface shows the Connect *rail* instead, see showAgentLinkPanel).
    showAgentLinkConnect() {
      // With relay sessions on, fullscreen connects through its rail instead.
      return this.connectMcpSupported && !(this.isFullscreenMode && RELAY_SESSIONS_ENABLED);
    },
    // MCP promo corner card, Fullscreen only (the header button stays for
    // every viewer). Editors only: it pitches drawing diagrams. Never over a
    // failed load.
    showFullscreenMcpCard() {
      return this.showAgentLinkConnect
        && this.isFullscreenMode
        && this.isDisplayMode
        && !this.hideHeader
        && !this.isLoadFailed
        && this.mcpPromoAllowed
        && !this.mcpPromoHidden;
    },
    // Connect MCP draws the official MCP mark: with a generic sparkles icon,
    // icon-only and hover-revealed, a customer could not find it (2026-10).
    connectMcpIcon() {
      return ICON_PATHS.mcp;
    },
    // The ids the headless tools take (read_diagram / update_diagram), so the
    // prompt sends the agent straight to this diagram. All synchronous: the
    // Forge context is populated during app boot.
    connectMcpTarget() {
      const ctx = window.forgeGlobal?.forgeContext ?? {};
      return {
        cloudId: ctx.cloudId ?? '',
        pageId: this.currentPageId ? String(this.currentPageId) : '',
        contentId: getForgeCustomContentId() ?? this.diagram?.id ?? '',
      };
    },
    // Collapsed (non-fullscreen) "● live" indicator (design §3 decision #8).
    showAgentLinkBadge() {
      return RELAY_SESSIONS_ENABLED && this.agentLinkMvpSupported && !this.isFullscreenMode;
    },
    // The Fullscreen Connect rail (design §5.1 ConnectPanel / §9).
    showAgentLinkPanel() {
      return RELAY_SESSIONS_ENABLED && this.agentLinkMvpSupported && this.isFullscreenMode;
    },
    // The fullscreen column is capped at 1000px so the byline under the diagram keeps a
    // readable line length. That reasoning is about TEXT, so it holds for the types whose
    // content is text the reader tracks line by line (sequence, openapi) and not for the
    // rendered-picture types. Measured on lite-stg in a 1280px window:
    // PlantUML hands back a fixed-size image (6228px on the #626 repro) that overflows
    // the column and scrolls, so capping only makes it scroll sooner; Graph scales to its
    // container (a 1008px board drawn into exactly 1000px), so capping only makes it
    // smaller. Both spend the window's remaining ~230px on nothing. .viewer-footer-row
    // keeps the cap, so the byline stays readable — it just no longer shares the
    // diagram's right edge, which an overflowing diagram does not have on screen anyway.
    //
    // Mermaid was grouped with the text types here and left capped. That was a misread:
    // a mermaid flowchart is a rendered picture, not lines of text a reader tracks, and
    // it behaves exactly like Graph — normalizeSvgSizing hands it width:100% with
    // max-width at the diagram's natural width, so it scales DOWN into whatever column
    // it is given, and the viewer has no zoom control to win that size back. Measured in
    // a 1920px window: the mermaid column was 1000px where PlantUML got 1864px, so a
    // diagram wider than 1000px was shrunk while 920px of the window sat empty
    // (ZEN-1207). Uncapped it draws at its natural width and stops there.
    fullscreenUncappedDiagram() {
      if (!this.isFullscreenMode) return false;
      return [DiagramType.PlantUml, DiagramType.Graph, DiagramType.Mermaid].includes(this.diagramType);
    },
    // Whether the rail actually takes its 316px of the fullscreen width. ConnectPanel
    // has no `idle` branch — before a session exists it renders nothing — and the only
    // way to start one is the small-macro Connect button, which is hidden in
    // fullscreen. Reserving the column anyway left a blank 332px strip beside the
    // diagram, so a wide PlantUML diagram began scrolling long before it ran out of
    // window. The aside stays mounted (it owns the session composable that hydrates
    // an existing session on load); only its width collapses.
    agentLinkRailReserved() {
      return this.showAgentLinkPanel && this.agentLinkState !== 'idle';
    },
    // Fullscreen toolbar link-status chip (Track H). Same gating as the rail,
    // but only once a session actually exists (connected/suspended/closed/
    // expired) — it names the bound diagram + TTL, so it has nothing to say
    // pre-pairing. #314 adds 'expired' so the chip actually leaves the live
    // variant once the client-side TTL watchdog fires, instead of staying on
    // whatever it last showed forever.
    showAgentLinkChip() {
      return this.showAgentLinkPanel && ['connected', 'suspended', 'closed', 'expired'].includes(this.agentLinkState);
    },
    agentLinkExpiresAt() {
      return this.agentLinkSession?.expiresAt.value ?? null;
    },
    agentLinkLastActivityAt() {
      return this.agentLinkSession?.lastActivityAt.value ?? null;
    },
    // Amendment D: the composable's honest already-linked lock countdown
    // (set from a mint 409's lockExpiresAt) — forwarded to the Fullscreen
    // ConnectPanel's already_linked SessionNotice.
    agentLinkLockExpiresAt() {
      return this.agentLinkSession?.alreadyLinkedUntil.value ?? null;
    },
    // Amendment F: the DO reported the 60-min absolute cap now bounds the
    // deadline — forwarded to ConnectPanel/SessionTtl to drop the "extends"
    // hint once bumps no longer move the meter.
    agentLinkAtCap() {
      return this.agentLinkSession?.atCap.value ?? false;
    },
    // Perceived-latency overlay gate (charter §6 Track F). Same type gating as
    // the other affordances, but NOT restricted to Fullscreen: the "AI is
    // thinking" state must show on the inline macro surface too (both surfaces
    // render .viewer-canvas). It renders nothing while idle.
    showAgentLinkThinking() {
      return this.agentLinkMvpSupported;
    },
    agentLinkThinking() {
      return this.agentLinkSession?.thinkingState.value ?? 'idle';
    },
    agentLinkState() {
      return this.agentLinkSession?.state.value ?? 'idle';
    },
    agentLinkToken() {
      return this.agentLinkSession?.token.value ?? null;
    },
    agentLinkActivityFeed() {
      return this.agentLinkSession?.activityFeed.value ?? [];
    },
  },
  watch: {
    // Diagram comments (#1047): a pin placed on the Refined layout belongs to that picture.
    magicActive(on) {
      viewerView.refined = !!on;
    },
    linkedRevision: {
      immediate: true,
      handler(selection) {
        if (!selection || this.versionsRequest) return;
        this.initialVersion = selection;
        this.versionsRequest++;
      },
    },
    // This page load's answer decides Edit, rename (see
    // editBlockedByPermission) and the Connect MCP pin (connectMcpPinned).
    // One request per page load, shared by the page's macros.
    pageEditPermissionQuery: {
      immediate: true,
      async handler(query) {
        if (!query) return;
        // A cached "yes" shows Edit at once; otherwise Edit is held back until
        // the answer arrives or 1.5 s pass (then it shows: fail open).
        const cached = cachedPageEditPermission(query.pageId, query.accountId);
        if (cached) this.pageEditPermission = cached;
        else {
          this.connectMcpEndReserved = true;
          setTimeout(() => { this.editHoldExpired = true; }, EDIT_HOLD_MS);
        }
        this.pageEditAnswer = canEditPageCached(query.pageId, query.accountId, { ask: canEditPage });
        const answer = await this.pageEditAnswer;
        if (!this.connectMcpUnmounted) this.pageEditPermission = answer;
        this.pageEditAnswer = null;
      },
    },
    showExportModal: {
      flush: 'sync',
      handler(active) {
        this.$emit('capture-mode-change', active);
        if (active) this.clearMagicHighlights();
        else if (this.magicActive) this.$nextTick(this.installMagicHighlights);
      },
    },
    relationshipHighlights() {
      this.clearMagicHighlights();
      if (this.magicActive) this.$nextTick(this.installMagicHighlights);
    },
    headerLayoutSignature() { this.$nextTick(this.updateHeaderStage); },
    // The pinned Connect MCP button changes the row's width without a
    // trigger main reacts to.
    connectMcpPinned() { this.$nextTick(this.updateHeaderStage); },
    'diagram.mermaidCode'() { this.resetMagic(); this.$nextTick(this.initializeMagic); },
    diagramType() { this.resetMagic(); this.$nextTick(this.initializeMagic); },
    'diagram.magic'() { this.resetMagic(); this.$nextTick(this.initializeMagic); },
    'diagram.title': {
      immediate: true,
      handler(title) {
        if (!isSavedRefusalTitle(title)) return;
        trackAnalyticsEvent('saved_refusal_title_hidden', {
          feature_area: 'ai',
          surface: 'viewer',
          macro_type: this.diagramType ?? 'none',
        });
      },
    },
    // Fires once per viewer per UTC day (the shown record dedupes across
    // every macro), after the header layout has settled so `header_stage` and
    // the placement are the ones the viewer actually sees.
    connectMcpShownEligible(eligible) {
      if (!eligible || this.connectMcpShownTracked) return;
      this.connectMcpShownTracked = true;
      const raf = window.requestAnimationFrame?.bind(window) ?? (cb => setTimeout(cb, 16));
      this.$nextTick(() => raf(() => raf(() => {
        if (this.connectMcpUnmounted || !this.connectMcpShownEligible) return;
        if (!this.connectMcpShownRecord?.recordShown()) return;
        const sample = mcpButtonShownSample(this.connectMcpPlacement);
        if (!sample.keep) return;
        trackAnalyticsEvent('agent_link_mcp_button_shown', this.connectMcpAnalytics({
          mcp_button_placement: this.connectMcpPlacement,
          mcp_button_reveal: this.connectMcpEffectiveReveal,
          ...(this.isFullscreenMode ? {} : { header_stage: this.headerStage }),
          ...(sample.rate < 1 ? { sample_rate: sample.rate } : {}),
        }));
      })));
    },
    showFullscreenMcpCard(visible) {
      if (!visible || this.mcpPromoShownTracked) return;
      this.mcpPromoShownTracked = true;
      this.mcpPromoState?.recordShown();
      const record = createConnectMcpShownRecord({
        cloudId: this.magicCloudId ?? window.forgeGlobal?.forgeContext?.cloudId,
        accountId: this.currentAccountId,
        placement: 'fullscreen_card',
      });
      if (!record.recordShown()) return;
      trackAnalyticsEvent('agent_link_mcp_button_shown', this.connectMcpAnalytics({
        mcp_button_placement: 'fullscreen_card',
        mcp_button_reveal: 'always',
      }));
    },
    // Fire viewer_load_failed when the error store slot becomes truthy while
    // the macro is in display (viewer) mode. The isDisplayMode guard prevents
    // false positives from editor-context syntax validation errors, which also
    // flow through the same store slot.
    '$store.state.error': {
      handler(error) {
        if (!error || !this.isDisplayMode) return;
        trackAnalyticsEvent('viewer_load_failed', {
          feature_area: 'macro',
          surface: 'viewer',
          macro_type: this.diagramType,
          failure_reason: errorMessage(error),
        });
      },
      immediate: true,
    },
    viewerLoadState: {
      immediate: true,
      handler(state) {
        if (!this.isDisplayMode) {
          return;
        }
        const failed = state === 'failed_with_source' || state === 'failed_without_source';
        if (state !== 'ready' && !failed) {
          return;
        }
        // A 'ready' here is only interesting as the answer to a retry — it is
        // the sole reason this watcher looks at the success state at all.
        this.reportRetryOutcome(state === 'ready' ? 'recovered' : 'failed_again');
        if (!failed) {
          return;
        }
        if (this.loadFailedTelemetryEmitted) {
          return;
        }
        this.loadFailedTelemetryEmitted = true;
        trackEvent('load_failed_shown', 'view', 'load_failed_generic', {
          state: state === 'failed_with_source' ? 'with_id' : 'no_id',
          content_id: String(this.failedCustomContentId ?? ''),
          surface: loadFailedSurface(window.forgeGlobal?.forgeContext),
          snapshot_lookup: this.loadError?.snapshotLookup ?? 'not_applicable',
          probe_outcome: this.loadError?.probeOutcome ?? 'not_run',
          had_cached_copy: !!getCachedContent(String(this.failedCustomContentId ?? '')),
          // Also on load_custom_content_v2_missing, so the two join per iframe.
          instance_nonce: getRenderIdentity().instance_nonce,
          // Why the load failed, from the store's DiagramLoadError. Unsampled,
          // unlike customcontent_orphan_observed, so every failed panel says
          // whether it was a 404, a 403/5xx or a thrown fetch (and which).
          ...(this.loadError?.directFetchStatus && { direct_fetch_status: this.loadError.directFetchStatus }),
          ...(this.loadError?.errorClass && { error_class: this.loadError.errorClass }),
          ...(this.loadError?.httpStatus !== undefined && { http_status: this.loadError.httpStatus }),
          ...(this.loadError?.errorName && { error_name: this.loadError.errorName }),
          ...(this.loadError?.errorMessage && { error_message: this.loadError.errorMessage }),
        });
      },
    },
  },
  created() {
    // Before the renderer in the slot mounts, so its first paint is not missed.
    this.stopDrawnWatch = onVisibleContentPainted(() => this.getCaptureNode(), () => { this.diagramDrawn = true; });
    // One useAgentLinkSession() instance per GenericViewer mount, shared by
    // the Connect button / live badge / Fullscreen rail below (whichever
    // template branch is active in THIS mount — see the cross-iframe note
    // on connectToAgent()). This placeholder instance is provisional: nothing
    // can invoke startConnect()/applyEdit() before mounted(), which swaps in
    // the real Forge-bridge-backed ops when relay sessions are on (or keeps
    // this one for standalone/dev/no-context).
    this.agentLinkSession = markRaw(useAgentLinkSession(createUnwiredBridgeOps(), {
      macroType: this.diagramType || 'none',
      clickSurface: 'viewer',
      // Wire the live-render seam even on this provisional instance. The
      // Fullscreen modal hydrates + applies an agent edit through whatever
      // agentLinkSession instance it has, and mounted()'s relay-backed swap does
      // NOT reliably run the same way in the modal iframe (see the hydration
      // block's comment) — so the Fullscreen may still be on THIS placeholder
      // when a dsl update arrives over the handoff. applyAgentDiagramUpdate
      // only needs $store (no bridge/relay), so it is safe here and is what
      // makes ISSUE-1 (Fullscreen re-render) robust to instance selection.
      onDiagramUpdated: (dsl, macroType) => this.applyAgentDiagramUpdate(dsl, macroType),
    }));
  },
  async mounted() {
    // Escape dismisses one layer at a time: an open More menu first, then
    // the Source panel (Fullscreen Viewer v2). The menu has its own
    // document-level Escape handler and calls stopPropagation(), which does
    // NOT stop a second listener on that same node — and because a child's
    // mounted() runs before its parent's, the menu would already have set
    // itself closed by the time this ran, so reading its state in the bubble
    // phase can't distinguish "menu was open" from "menu was never open".
    // Capture runs before either bubble listener, so the state read here is
    // the state at keypress.
    document.addEventListener('keydown', this.onEscapeKeydown, true);
    this.startHeaderLayout();
    this.resolveLicenseNotice();
    this.resolveSiteEnforcementNotice();
    // Export entry (see openExport): the modal was opened BY the Export PNG
    // button, so the dialog opens here on arrival. On 'diagramLoaded', not on
    // mount — the dialog captures its preview off the `visible` watcher, and
    // at mount the renderer has not painted yet, so the user would land on a
    // blank preview and a Refresh click. Graph and OpenAPI emit no such event;
    // they keep the button.
    if (this.isExportEntryModal) {
      // Cover the ungated Fullscreen viewer immediately. Preview capture waits
      // for the readiness signals below, but viewer-only controls must never be
      // exposed during that wait.
      this.showExportModal = true;
      // Two readiness signals, one per renderer family: the text-DSL viewers
      // emit 'diagramLoaded', Graph and OpenAPI emit 'viewerRenderSettled'
      // once their own output has painted. The dialog captures its preview the
      // moment it becomes visible, so opening before either would capture an
      // empty container.
      EventBus.$on('diagramLoaded', this.onDiagramLoadedOpenExport);
      EventBus.$on('viewerRenderSettled', this.onDiagramLoadedOpenExport);
      // Last resort, not the normal path: a renderer that never reports (a
      // crashed DrawIO boot, a SwaggerUI that throws) would otherwise leave the
      // user in Fullscreen with no dialog and no way to reach one.
      this.exportAutoOpenTimer = setTimeout(this.openExportOnce, EXPORT_AUTO_OPEN_FALLBACK_MS);
    }
    try {
      // SecondDiagramPrompt's author-match display condition — fails closed
      // (stays null) on any resolve error, which the prompt already treats
      // as "not the creator".
      const ctx = await getContext();
      this.currentAccountId = ctx?.accountId ?? null;
      this.magicCloudId = ctx?.cloudId ?? null;
      this.accountResolved = true;
    } catch (e) {
      console.error('Failed to resolve current accountId:', e);
    } finally {
      this.magicIdentityReady = true;
      this.initializeMagic();
    }
    // Not gated on the diagram type: the store can still be loading it, and
    // both records are read only behind showAgentLinkConnect anyway.
    {
      const promoScope = {
        cloudId: this.magicCloudId ?? window.forgeGlobal?.forgeContext?.cloudId,
        accountId: this.currentAccountId,
      };
      this.connectMcpShownRecord = createConnectMcpShownRecord(promoScope);
      this.mcpPromoState = createMcpPromoState(promoScope);
      this.mcpPromoAllowed = this.mcpPromoState.canShow();
    }
    // Live Agent Link real bridge (design §4.2/§4.4): when relay sessions are
    // on and a real Forge-bridge context (globals.apWrapper) is available,
    // swap the placeholder for the ApWrapper2-backed bridge so writeDiagram
    // actually persists via saveCustomContentV2 — wrapped in createBridgeOps
    // so the write-scope guard (only the bound contentId) still applies.
    // Standalone/dev/no-context keeps the unwired placeholder, which fails
    // loudly instead of silently doing nothing (see bridgeOps.ts).
    if (RELAY_SESSIONS_ENABLED && globals.apWrapper) {
      const bridge = createForgeAgentLinkBridge({ apWrapper: globals.apWrapper });
      // Relay wiring (design §4.3): only in a real Forge runtime — cloudId
      // has no standalone-context equivalent (getStandaloneContext() never
      // sets one), so standalone/dev keeps the flag-on Connect UI usable
      // (state machine, activity feed) without a live relay channel behind it.
      let relay;
      if (forgeGlobal.isForge) {
        try {
          const ctx = await getContext();
          const pageId = await globals.apWrapper._getCurrentPageId();
          relay = {
            boundContext: {
              cloudId: ctx.cloudId,
              pageId: String(pageId),
              contentId: this.diagram.id,
            },
          };
        } catch (e) {
          console.error('Failed to resolve agent-link relay context:', e);
        }
      }
      this.agentLinkSession = markRaw(useAgentLinkSession(createBridgeOps(bridge, this.diagram.id), {
        macroType: this.diagramType || 'none',
        clickSurface: 'viewer',
        relay,
        onDiagramUpdated: (dsl, macroType) => this.applyAgentDiagramUpdate(dsl, macroType),
      }));
      // Track G: an INLINE (non-Fullscreen) mount may be a fresh iframe reload
      // that just lost a previous instance's live relay WS — forgeIndex.ts's
      // Fullscreen onClose calls `location.reload()` on this iframe
      // UNCONDITIONALLY, not only for an explicit Disconnect (see
      // attemptReattach()'s doc comment). Reattach to that instance's own
      // persisted session by the SAME token rather than resetting to idle.
      // Fullscreen-mode mounts must NEVER call this — they have their own
      // display-only hydration below (showAgentLinkPanel), and opening a
      // second relay socket here would violate "one live connection" (design
      // §3 decision #8).
      if (!this.isFullscreenMode) {
        this.agentLinkSession.attemptReattach();
      }
    }
    // Fullscreen hydration (finding #3, manual test 2026-07-08; finding #4,
    // live spot-check 2026-07-09): this mount may BE the separate Fullscreen
    // iframe/Vue-app instance that connectToAgent() opens (see that method's
    // comment) — freshly idle, with no token of its own. If the inline
    // instance already persisted a live session (sessionHandoff.ts), show it
    // instead of rendering ConnectPanel with nothing. hydrateFrom() is
    // display-only — never mints a second token or opens a second relay
    // socket — so this is safe to run unconditionally whenever the rail is
    // actually showing.
    //
    // DELIBERATELY NOT gated on `globals.apWrapper`
    // above: live spot-check found the Fullscreen modal iframe's `agentLinkSession`
    // stuck in 'idle' with a real session already sitting in localStorage —
    // that block (which builds the Forge-bridge-backed instance AND used to
    // own this hydration) doesn't reliably run the same way in the
    // Fullscreen iframe as it does inline. The rail is display-only; it
    // doesn't need the bridge/relay to show a token, so hydration must not
    // depend on that block having run.
    if (this.showAgentLinkPanel) {
      // pageId without apWrapper (finding #4): the block above resolves
      // relay.boundContext.pageId via `globals.apWrapper._getCurrentPageId()`,
      // which this hydration no longer waits on. Try the same synchronous,
      // apWrapper-free source copyLink() already uses (forgeContext is
      // populated during the app's boot, before any component mounts — see
      // forgeIndex.ts's initializeContext()/initForgeContext()). Fall back to
      // readAnySession()/watchForAnyHandoff() (sessionHandoff.ts) — a scan of
      // every `agentLinkSession:*` key for the freshest live one — when no
      // pageId is resolvable at all; there is normally exactly one active
      // session, so "freshest session, any pageId" is an acceptable stand-in.
      // Hydrate the current record immediately (so the token/prompt shows on
      // first paint), then ALWAYS keep watching. The handoff record starts
      // 'waiting' and later flips to 'connected' when an agent pairs (the
      // relay owner persists that via onAgentConnected). A one-shot hydrate on
      // a found record would miss that later update and the Fullscreen panel
      // would never reach 'connected' (no green border) even though
      // localStorage says connected. watchForHandoff() re-reads + hydrates
      // idempotently, so the extra immediate hydrate above is harmless.
      const pageId = window.forgeGlobal?.forgeContext?.extension?.content?.id;
      if (pageId != null) {
        const handoff = readSession(String(pageId));
        if (handoff) this.agentLinkSession.hydrateFrom(handoff);
        this._agentLinkHandoffUnsubscribe = this.agentLinkSession.watchForHandoff(String(pageId));
      } else {
        const handoff = readAnySession();
        if (handoff) this.agentLinkSession.hydrateFrom(handoff);
        this._agentLinkHandoffUnsubscribe = this.agentLinkSession.watchForAnyHandoff();
      }
    }
  },
  beforeUnmount() {
    this.stopDrawnWatch();
    this.licenseNoticeRequestId++;
    clearTimeout(this.licenseNoticeExpiryTimer);
    this.connectMcpUnmounted = true;
    this.headerResizeObserver?.disconnect();
    this.headerResizeObserver = null;
    if (this.magicThanksTimer) {
      clearTimeout(this.magicThanksTimer);
      this.magicThanksTimer = null;
    }
    this.clearMagicHighlights();
    this.magicGeneration++;
    document.removeEventListener('keydown', this.onEscapeKeydown, true);
    EventBus.$off('diagramLoaded', this.onDiagramLoadedOpenExport);
    EventBus.$off('viewerRenderSettled', this.onDiagramLoadedOpenExport);
    if (this.exportAutoOpenTimer) {
      clearTimeout(this.exportAutoOpenTimer);
      this.exportAutoOpenTimer = null;
    }
    // Cleans up the storage-event listener + poll interval started by
    // watchForHandoff() above (no-op if it was never set up, e.g. relay
    // sessions off or non-fullscreen).
    this._agentLinkHandoffUnsubscribe?.();
    this._agentLinkHandoffUnsubscribe = null;
  },
  methods: {
    setZoomHeaderTarget(element) {
      this.zoomHeaderTarget = element ? markRaw(element) : null;
    },
    magicIdentity(sourceHash) {
      return { accountId: this.currentAccountId, cloudId: this.magicCloudId,
        contentId: this.diagram?.id, sourceHash };
    },
    magicSessionKey(sourceHash) {
      const id = this.magicIdentity(sourceHash);
      return JSON.stringify([id.accountId, id.cloudId, id.contentId, id.sourceHash]);
    },
    persistMagicChoice(choice, sourceHash) {
      this.magicSessionChoice = choice;
      this.magicSessionChoiceKey = this.magicSessionKey(sourceHash);
      const persistent = writeMagicPreference(this.magicIdentity(sourceHash), choice);
      this.magicEvent('magic_preference_changed', {
        magic_preference: choice, magic_preference_storage: persistent ? 'persistent' : 'session',
      });
    },
    reportMagicAssessment(eventName, propertyName, value, source, artifact) {
      if (this.diagramType !== DiagramType.Mermaid || (this.diagram?.mermaidCode ?? '') !== source
        || this.diagram?.magic !== artifact) return;
      const reported = eventName === 'magic_availability_checked'
        ? this.magicAvailabilityReported : this.magicDefaultReported;
      const contentId = this.diagram?.id;
      if (reported.some(item => item.source === source && item.artifact === artifact && item.contentId === contentId)) return;
      reported.push({ source, artifact, contentId });
      this.magicEvent(eventName, { [propertyName]: value });
    },
    async initializeMagic() {
      // Runs inline too since the staged header's Refined toggle (2026-10).
      if (!this.magicIdentityReady || this.diagramType !== DiagramType.Mermaid
        || this.magicActive || this.magicPending || this.magicInitializing) return;
      const generation = this.magicGeneration;
      const attempt = ++this.magicInitializeAttempt;
      const source = this.diagram.mermaidCode ?? '';
      const artifact = this.diagram.magic;
      if (!artifact) {
        // Inline, a Mermaid diagram without an artifact is the common case, not
        // a Magic assessment: reporting it would add an event per page view.
        // Writeback still runs inline (rate-limited per browser) so a staged
        // layout reaches viewers who never open Fullscreen.
        this.requestMagicWriteback();
        if (!this.isFullscreenMode) return;
        this.reportMagicAssessment('magic_availability_checked', 'magic_availability', 'missing_artifact', source, artifact);
        this.reportMagicAssessment('magic_default_resolved', 'magic_default_result', 'original_unavailable', source, artifact);
        return;
      }
      this.magicInitializing = true;
      try {
        const result = await validateMagicArtifact(artifact, source);
        if (generation !== this.magicGeneration || this.diagramType !== DiagramType.Mermaid
          || this.diagram.mermaidCode !== source || this.diagram.magic !== artifact) return;
        if ('reason' in result) {
          if (result.reason === 'stale_source') this.requestMagicWriteback();
          this.reportMagicAssessment('magic_availability_checked', 'magic_availability', result.reason, source, artifact);
          this.reportMagicAssessment('magic_default_resolved', 'magic_default_result', 'original_unavailable', source, artifact);
          return;
        }
        this.reportMagicAssessment('magic_availability_checked', 'magic_availability', 'available', source, artifact);
        this.magicAvailable = true;
        await this.loadMagicFeedback(artifact, source);
        if (generation !== this.magicGeneration || this.diagram.mermaidCode !== source || this.diagram.magic !== artifact) return;
        const persisted = readMagicPreference(this.magicIdentity(artifact.sourceHash));
        const session = this.magicSessionChoiceKey === this.magicSessionKey(artifact.sourceHash) ? this.magicSessionChoice : null;
        if ((persisted ?? session) === 'original') {
          this.reportMagicAssessment('magic_default_resolved', 'magic_default_result', 'original_preferred', source, artifact);
          return;
        }
        await this.showMagic('automatic', result);
        if (this.magicGeneration === generation + 1) {
          this.reportMagicAssessment('magic_default_resolved', 'magic_default_result',
            this.magicActive ? 'magic_shown' : 'original_render_failed', source, artifact);
        }
      } catch {
        if (generation === this.magicGeneration && this.diagram.mermaidCode === source && this.diagram.magic === artifact) {
          this.reportMagicAssessment('magic_availability_checked', 'magic_availability', 'check_failed', source, artifact);
          this.reportMagicAssessment('magic_default_resolved', 'magic_default_result', 'original_unavailable', source, artifact);
        }
      } finally {
        if (attempt === this.magicInitializeAttempt) this.magicInitializing = false;
      }
    },
    async requestMagicWriteback() {
      const diagram = this.diagram;
      const contentId = diagram?.id;
      const source = diagram?.mermaidCode;
      const artifact = diagram?.magic;
      if (this.diagramType !== DiagramType.Mermaid
        || diagram?.source !== DataSource.CustomContent || diagram?.isCopy || diagram?.recoveredFromOrphan
        || typeof contentId !== 'string' || !/^\d{1,30}$/.test(contentId) || typeof source !== 'string') return;
      // One attempt per diagram/source per iframe. Duplicate readiness signals
      // and unavailable backend responses must not create a polling loop.
      if (this.magicWritebackAttempts.some(item => item.contentId === contentId && item.source === source)) return;
      // Inline adds a per-browser 24h limit (~10k inline Mermaid views a day);
      // Fullscreen keeps retrying once per iframe.
      const inline = !this.isFullscreenMode;
      // Inline means the page-view macro only: the editor preview (Workspace ->
      // DiagramPortal, hide-header / non-display mode) would send one request
      // per edited source and cannot show the refined layout anyway.
      if (inline && (!this.isDisplayMode || this.hideHeader)) return;
      // Record the attempt before the first await: the account lookup below must
      // not open a window for a duplicate readiness signal to slip past the
      // check above and send a second request.
      this.magicWritebackAttempts.push({ contentId, source });
      // The inline per-browser claim comes first and covers the skipped path
      // too: a guest reloading a 20-diagram page reports each diagram once a
      // day, not once per page view, and a repeat view costs no lookup.
      if (inline && !claimInlineMagicWriteback(contentId, source)) return;
      // Forge sends no user token on invokeRemote for guest and anonymous
      // viewers, so the call could only fail. Ask before sending anything.
      // Anything unclear ('unknown') proceeds; the backend's 403
      // no_user_credential is the backstop.
      let kind = 'unknown';
      try {
        kind = await viewerAccountKind({ accountId: this.currentAccountId ?? undefined, clientDomain: getClientDomain() });
      } catch { /* Fail open, like an unknown answer. */ }
      if (kind === 'guest' || kind === 'anonymous') {
        this.magicEvent('magic_writeback_skipped', { magic_writeback_reason: `${kind}_viewer` });
        return;
      }
      const started = performance.now();
      const generation = this.magicGeneration;
      if (!inline) this.magicEvent('magic_writeback_requested');
      let outcome = 'unavailable';
      let reason = 'unknown';
      try {
        const result = await callRemote('/magic-writeback', 'POST', { contentId });
        const known = ['written', 'existing', 'miss', 'source_changed', 'unavailable', 'conflict', 'invalid_target'];
        if (known.includes(result?.outcome)) outcome = result.outcome;
        if (outcome === 'unavailable') reason = typeof result?.reason === 'string' && /^[a-z_]{1,24}(_\d{3})?$/.test(result.reason) ? result.reason : 'unknown';
        if ((outcome === 'written' || outcome === 'existing') && result.artifact
          && this.magicGeneration === generation && this.diagram === diagram
          && this.diagram.id === contentId && this.diagram.mermaidCode === source && this.diagram.magic === artifact) {
          const validated = await validateMagicArtifact(result.artifact, source);
          if ('svg' in validated && this.magicGeneration === generation && this.diagram === diagram
            && this.diagram.id === contentId && this.diagram.mermaidCode === source && this.diagram.magic === artifact) {
            this.diagram.magic = result.artifact;
          }
        }
      } catch (error) {
        // Original remains usable when optional delivery is unavailable. Only a
        // status code is kept; never the error text.
        // The backend answers 403 { error: 'no_user_credential' } when Forge sent
        // no user token. Check it before the generic status mapping.
        if (!(error instanceof RemoteCallError)) reason = 'client_exception';
        else reason = error.errorCode === 'no_user_credential' ? 'no_user_credential' : `remote_${error.status}`;
      }
      finally {
        // Inline, a miss is the common no-op answer; only real deliveries and
        // failures are worth an event.
        if (!inline || outcome !== 'miss') this.magicEvent('magic_writeback_completed', { magic_writeback_outcome: outcome, ...(outcome === 'unavailable' ? { magic_writeback_reason: reason } : {}), duration_ms: Math.round(performance.now() - started) });
      }
    },
    magicEvent(name, properties = {}) {
      trackAnalyticsEvent(name, {
        feature_area: 'ai', surface: this.isFullscreenMode ? 'fullscreen' : 'viewer', macro_type: 'mermaid', ...properties,
      });
    },
    resetMagic(preserveAvailable = false) {
      this.clearMagicHighlights();
      const wasAvailable = this.magicAvailable;
      if (this.magicPending && this.magicStartedAt != null) {
        this.magicEvent('magic_view_failed', {
          magic_failure_reason: 'source_changed',
          duration_ms: Math.round(performance.now() - this.magicStartedAt),
        });
      }
      this.magicGeneration++;
      this.magicInitializeAttempt++;
      this.magicActive = false;
      this.magicSvg = null;
      this.magicPending = false;
      this.magicStartedAt = null;
      this.magicFeedback = '';
      this.magicAvailable = preserveAvailable && wasAvailable;
      if (!preserveAvailable) {
        this.magicLayoutFeedback = null;
        this.magicPreviousFeedback = null;
        this.magicFeedbackGeneration = null;
        this.magicFeedbackThanked = false;
      }
      this.magicInitializing = false;
    },
    async toggleMagic(activation = 'manual') {
      if (this.magicActive) {
        this.persistMagicChoice('original', this.diagram.magic.sourceHash);
        this.resetMagic(true);
        this.magicEvent('magic_view_restored');
        return;
      }
      if (this.magicPending || this.diagramType !== DiagramType.Mermaid) return;
      await this.showMagic(activation);
    },
    async showMagic(activation = 'manual', validated = null) {
      const started = performance.now();
      this.magicStartedAt = started;
      const generation = ++this.magicGeneration;
      const source = this.diagram.mermaidCode ?? '';
      const artifact = this.diagram.magic;
      this.magicPending = true;
      this.magicFeedback = '';
      this.magicEvent('magic_view_requested', { magic_activation: activation });
      try {
        const result = validated ?? await validateMagicArtifact(artifact, source);
        if (generation !== this.magicGeneration || this.diagramType !== DiagramType.Mermaid
          || this.diagram.mermaidCode !== source || this.diagram.magic !== artifact) return;
        if ('reason' in result) {
          this.magicAvailable = false;
          this.magicFeedback = result.reason === 'stale_source'
            ? 'This refined layout is for an earlier version of the diagram.'
            : 'Refined layout could not be shown. The original diagram is still available.';
          this.magicEvent('magic_view_failed', { magic_failure_reason: result.reason, duration_ms: Math.round(performance.now() - started) });
          return;
        }
        this.magicSvg = result.svg;
        this.magicAvailable = true;
        this.magicActive = true;
        await this.$nextTick();
        if (generation !== this.magicGeneration) return;
        if (!this.$refs.magicViewport?.$el?.querySelector('svg')) throw new Error('Magic SVG did not render');
        await this.$refs.magicViewport.attach();
        if (generation === this.magicGeneration) {
          await this.installMagicHighlights();
          if (generation !== this.magicGeneration) return;
          if (activation === 'manual') this.persistMagicChoice('magic', artifact.sourceHash);
          this.magicEvent('magic_view_succeeded', { magic_activation: activation, duration_ms: Math.round(performance.now() - started) });
          await this.loadMagicFeedback(artifact, source);
        }
      } catch {
        if (generation !== this.magicGeneration) return;
        this.magicActive = false;
        this.magicAvailable = false;
        this.magicSvg = null;
        this.magicFeedback = 'Refined layout could not be shown. The original diagram is still available.';
        this.magicEvent('magic_view_failed', { magic_failure_reason: 'render_failed', duration_ms: Math.round(performance.now() - started) });
      } finally {
        if (generation === this.magicGeneration) {
          this.magicPending = false;
          this.magicStartedAt = null;
        }
      }
    },
    clearMagicHighlights() {
      this.magicHighlightCleanup?.();
      this.magicHighlightCleanup = null;
      this.magicHighlightController?.destroy();
      this.magicHighlightController = null;
      this.$emit('magic-highlight-ready', false);
    },
    async installMagicHighlights() {
      // Inline too: the staged header shows the refined layout in the page
      // macro, and the original Mermaid canvas is highlighted there as well.
      if (!this.magicActive || !this.relationshipHighlights || this.showExportModal
        || this.diagramType !== DiagramType.Mermaid) return;
      const generation = this.magicGeneration;
      const source = this.diagram?.mermaidCode ?? '';
      const artifact = this.diagram?.magic;
      try {
        const model = await parseMermaidFlowchart(normalizeMermaidWhitespace(source));
        if (generation !== this.magicGeneration || !this.magicActive || !this.relationshipHighlights
          || this.showExportModal || this.diagram?.mermaidCode !== source || this.diagram?.magic !== artifact) return;
        const svg = this.$refs.magicViewport?.$el?.querySelector('svg');
        if (!svg) return;
        this.clearMagicHighlights();
        this.magicHighlightController = attachPreparedSvgHighlights(svg, model);
        // Every distinct target is one use (the feedback pill waits for the
        // third); a hover that turns into a click on the same target is one use.
        let reported = null, timer = null, hovered = null;
        const target = event => {
          const el = event.target.closest?.('[data-hit-node],[data-hit-edge],g[data-node],path[data-edge]');
          if (!el || !svg.contains(el)) return null;
          return { el, kind: el.hasAttribute('data-hit-group') || el.hasAttribute('data-group')
            ? 'group' : el.hasAttribute('data-hit-node') || el.hasAttribute('data-node') ? 'node' : 'edge' };
        };
        const cancel = () => { clearTimeout(timer); timer = null; hovered = null; };
        const report = item => {
          if (!item || item.el === reported || generation !== this.magicGeneration) return;
          reported = item.el; cancel(); this.$emit('magic-highlight-used', { kind: item.kind });
        };
        const over = event => {
          const item = target(event);
          if (!item || hovered === item.el) return;
          cancel(); hovered = item.el;
          timer = setTimeout(() => report(item), 700);
        };
        const out = event => {
          if (hovered && hovered.contains(event.target) && !hovered.contains(event.relatedTarget)) cancel();
        };
        const select = event => report(target(event));
        const listeners = [['pointerover', over], ['pointerout', out], ['pointerleave', cancel], ['click', select], ['focusin', select]];
        for (const [name, handler] of listeners) svg.addEventListener(name, handler);
        this.magicHighlightCleanup = () => { cancel(); for (const [name, handler] of listeners) svg.removeEventListener(name, handler); };
        this.$emit('magic-highlight-ready', true);
      } catch {
        // A drawing without a complete source binding remains readable, with
        // the optional relationship overlay unavailable.
        this.clearMagicHighlights();
      }
    },
    async loadMagicFeedback(artifact, source) {
      try {
        const generation = await magicGenerationKey(artifact);
        if (this.diagram?.magic !== artifact || this.diagram?.mermaidCode !== source) return;
        const sameGeneration = this.magicFeedbackGeneration === generation;
        this.magicFeedbackGeneration = generation;
        const sessionKey = this.magicSessionKey(artifact.sourceHash) + ':' + generation;
        // This runs twice (when the artifact proves available, and again after
        // the Magic view attaches). A vote cast in between has no stored copy
        // when there is no storage key (anonymous viewers, blocked
        // localStorage), so a plain re-read erased it and the survey came back
        // after the thanks. Keep this view's own vote for the same generation.
        this.magicPreviousFeedback = readMagicFeedback(this.magicIdentity(artifact.sourceHash), generation)
          ?? (sameGeneration ? this.magicLayoutFeedback : null);
        // Inline, the survey only shows to viewers who have not voted yet.
        if (!this.magicFeedbackPrompted[sessionKey] && (this.isFullscreenMode || this.magicPreviousFeedback == null)) {
          this.magicFeedbackPrompted[sessionKey] = true;
          this.magicEvent('magic_layout_feedback_prompt_shown');
        }
      } catch {
        // Optional browser-local feedback must not affect diagram rendering.
      }
    },
    selectMagicLayoutFeedback(choice) {
      if ((!this.magicActive && !this.magicAvailable) || !this.magicFeedbackGeneration
        || !['magic', 'original', 'no_preference'].includes(choice)) return;
      const previous = this.magicLayoutFeedback ?? this.magicPreviousFeedback;
      if (this.magicLayoutFeedback === choice) return;
      this.magicLayoutFeedback = choice;
      this.magicPreviousFeedback = choice;
      this.magicFeedbackThanked = true;
      if (!this.isFullscreenMode) {
        if (this.magicThanksTimer) clearTimeout(this.magicThanksTimer);
        this.magicThanksTimer = setTimeout(() => {
          this.magicThanksTimer = null;
          this.magicFeedbackThanked = false;
        }, INLINE_SURVEY_THANKS_MS);
      }
      writeMagicFeedback(this.magicIdentity(this.diagram.magic.sourceHash), this.magicFeedbackGeneration, choice);
      this.magicEvent(previous == null ? 'magic_layout_feedback_submitted' : 'magic_layout_feedback_updated', { magic_layout_preference: choice });
    },
    // See the addEventListener comment in mounted() for why this is a
    // capture-phase listener. Yields to the More menu while it is open so one
    // Escape dismisses one layer.
    onEscapeKeydown(e) {
      if (e.key !== 'Escape' || this.$el.querySelector?.('dialog[open]')) return;
      // The rename input's own keydown.esc handler owns Escape while it is
      // open — cancelling the rename must not also close the source panel.
      if (this.isRenaming) return;
      if (this.$refs.moreMenu?.open || this.$refs.attributionFooter?.open) return;
      if (this.showConnectMcpDialog) {
        this.closeConnectMcpDialog('escape');
        return;
      }
      if (!this.showSourcePanel) return;
      this.showSourcePanel = false;
    },
    // Export PNG (code review): give ExportModal the actual DOM node instead
    // of a global document.querySelector('.screen-capture-content'), which
    // only worked by the accident of exactly one copy ever being mounted at
    // once. Same ref name on mutually exclusive branches resolves to
    // whichever one is actually rendered; null while the load-failed panel
    // has replaced the capture branch.
    // ----- staged header ---------------------------------------------------
    // The stage is measured against the WHOLE viewer's width, not
    // .viewer-frame / .viewer-edge-top: an auto frame is fit-content, so its
    // width follows the header itself and observing it would feed back.
    startHeaderLayout() {
      // $refs, not $el: the template opens with a comment, so $el is not the root element.
      const root = this.$refs.viewerRoot;
      if (this.isFullscreenMode || typeof ResizeObserver === 'undefined' || !(root instanceof Element)) return;
      this.headerResizeObserver = new ResizeObserver(() => this.scheduleHeaderLayout());
      this.headerResizeObserver.observe(root);
      // The docked comments list narrows the surface, not the viewer (F13); its
      // width is not fed by the header, so observing it cannot feed back.
      const sidebar = root.querySelector('#zenuml-comments-sidebar');
      if (sidebar) this.headerResizeObserver.observe(sidebar);
      // Web fonts change every text width the stage was computed from.
      document.fonts?.ready?.then(() => this.scheduleHeaderLayout()).catch(() => {});
      // Decide before the first paint (#1608 F2): the row a reader can see
      // or click is the decided row from its first frame. The resize
      // observer and fonts still schedule a frame for later changes.
      this.$nextTick(this.updateHeaderStage);
    },
    scheduleHeaderLayout() {
      if (this.headerLayoutFrame) return;
      const raf = window.requestAnimationFrame?.bind(window) ?? (cb => setTimeout(cb, 16));
      this.headerLayoutFrame = raf(() => {
        this.headerLayoutFrame = null;
        this.updateHeaderStage();
      });
    },
    headerTextContext() {
      if (!this.headerCanvasContext) {
        this.headerCanvasContext = document.createElement('canvas').getContext?.('2d') ?? null;
      }
      return this.headerCanvasContext;
    },
    // Main's title rule picks the stage (viewerHeaderLayout.ts). Only the
    // stage-dependent controls are modelled; everything else in the row is
    // read off the DOM as it stands, so chips, Connect and slot actions are
    // accounted for exactly. Then, in the same pass, the overflow level
    // (#1600): if the row's widths do not fit the column at main's stage,
    // the stages left, then Edit, Refined, Fullscreen and zoom move into
    // More, as few as make them fit. The decision reads widths only, never
    // where the rendered row ends (an embed frame with a wide diagram ends
    // past the column; a focused control scrolls the clipped row), so it is
    // the same from the first frame on, whatever the row shows now.
    updateHeaderStage() {
      if (this.isFullscreenMode || !this.isDisplayMode || this.hideHeader || this.isLoadFailed) return;
      const root = this.$refs.viewerRoot;
      const edge = root?.querySelector?.('.viewer-edge-top');
      const area = edge?.querySelector('.viewer-title-area');
      const titleEl = edge?.querySelector('.viewer-title');
      const actions = edge?.querySelector('.viewer-top-actions');
      const frame = root?.querySelector?.('.viewer-frame');
      const surface = root?.querySelector?.('.viewer-surface');
      if (!edge || !area || !titleEl || !actions || !frame || !surface) return;
      // A viewer-sidebar slot shares the row with the surface.
      const besideSurface = Array.from(surface.parentElement?.children ?? [])
        .filter(el => el !== surface)
        .reduce((total, el) => total + el.getBoundingClientRect().width, 0);
      const column = root.clientWidth - besideSurface;
      if (!column) return; // detached, or a layout-less test DOM
      const ctx = this.headerTextContext();
      if (!ctx) return;
      // The zoom buttons' width, read while they are in the row.
      const zoomEl = this.zoomHeaderTarget;
      if (zoomEl && !this.headerSpilled.includes('zoom')) {
        const zoomWidth = zoomEl.childElementCount ? Math.round(zoomEl.getBoundingClientRect().width) : 0;
        if (zoomWidth !== this.headerZoomWidth) this.headerZoomWidth = zoomWidth;
      }
      const edgeStyle = getComputedStyle(edge);
      const titleStyle = getComputedStyle(titleEl);
      const titleFont = `${titleStyle.fontWeight} ${titleStyle.fontSize} ${titleStyle.fontFamily}`;
      const measureTitle = (text) => { ctx.font = titleFont; return ctx.measureText(text).width; };
      const measureLabel = (text, size) => { ctx.font = `500 ${size}px ${edgeStyle.fontFamily}`; return ctx.measureText(text).width; };
      const chrome = (frame.offsetWidth - frame.clientWidth)
        + (parseFloat(edgeStyle.paddingLeft) || 0) + (parseFloat(edgeStyle.paddingRight) || 0)
        + (parseFloat(getComputedStyle(area).marginRight) || 0);
      // The hint is not a neighbour of the title: it takes the title's place.
      const hintEl = area.querySelector('.viewer-comment-hint-visible');
      const titleNeighbours = Math.max(0, area.getBoundingClientRect().width - titleEl.getBoundingClientRect().width
        - (hintEl ? hintEl.getBoundingClientRect().width + (parseFloat(getComputedStyle(area).columnGap) || 0) : 0));
      const model = this.headerModel;
      // The width of everything in the row that is not modelled: the same
      // at every stage and spill, so the passes agree whatever row is shown.
      const unmodelled = actions.getBoundingClientRect().width
        - controlsWidth(model, this.headerStage, measureLabel, this.headerSpill);
      const rowInputs = {
        title: this.title,
        model,
        measureTitle,
        measureLabel,
        column,
        fixed: chrome + titleNeighbours + unmodelled,
        edgePaddingRight: parseFloat(edgeStyle.paddingRight) || 0,
        clipsRow: this.isWide,
      };
      // Comment mode (#1575, Figma 07.10): the hint replaces the title and
      // truncates on its own; the controls keep the row they had so nothing
      // moves under the pointer, as long as the narrowest hint form (icon +
      // "Esc") fits. If it stops fitting (the list docks, the first comment
      // adds a count) the row goes up overflow levels until it fits, never
      // down. Re-picked when comment mode ends (the hint is in the layout
      // signature).
      if (this.commentHint) {
        const measureHint = (text) => measureLabel(text, 13);
        const hintFloor = HINT_ICON_WIDTH(measureHint);
        const spaceAt = (s, n) => column - rowInputs.fixed - controlsWidth(model, s, measureLabel, n);
        if (spaceAt(this.headerStage, this.headerSpill) < hintFloor) {
          const mainStage = pickHeaderRow({ ...rowInputs, clipsRow: false }).stage;
          const max = overflowSteps(model, mainStage);
          const levels = [...Array(max + 1).keys()].map(level => resolveOverflow(model, mainStage, level));
          const current = levels.findIndex(r => r.stage === this.headerStage && r.spill === this.headerSpill);
          const later = levels.slice(current + 1);
          const up = later.find(r => spaceAt(r.stage, r.spill) >= hintFloor) ?? later[later.length - 1];
          if (up) {
            this.headerStage = up.stage;
            this.headerSpill = up.spill;
          }
        }
        // The visible hint takes the widest form that fits, or none; never clipped.
        const space = Math.max(0, Math.floor(spaceAt(this.headerStage, this.headerSpill)));
        const form = pickCommentHintForm(space, this.commentHint, this.commentHintShort, measureHint);
        if (form !== this.commentHintForm) this.commentHintForm = form;
        return;
      }
      // Main's stage, then, where the frame clips the row, the overflow level
      // (pickHeaderRow). A wide (100%) frame clips at the column; an auto
      // frame is fit-content and grows with the row while the page scrolls
      // sideways, so main's row is reachable there and stays.
      const { stage, spill, titleSpace } = pickHeaderRow(rowInputs);
      if (stage !== this.headerStage) this.headerStage = stage;
      if (spill !== this.headerSpill) this.headerSpill = spill;
      if (titleSpace !== this.headerTitleSpace) this.headerTitleSpace = titleSpace;
    },
    moreMenuZoom(label) {
      this.zoomHeaderTarget?.querySelector(`button[aria-label="${label}"]`)?.click();
    },
    onHeaderFocusIn() {
      this.headerFocusWithin = true;
    },
    onHeaderFocusOut(e) {
      if (!e.currentTarget?.contains(e.relatedTarget)) this.headerFocusWithin = false;
    },
    onMoreMenuOpened() {
      this.moreMenuOpen = true;
      trackAnalyticsEvent('viewer_more_menu_opened', {
        feature_area: 'macro',
        surface: this.isFullscreenMode ? 'fullscreen' : 'viewer',
        macro_type: this.diagramType ?? 'none',
        ...(this.isFullscreenMode ? {} : { header_stage: this.headerStage }),
      });
    },
    // The action runs inside the click (clipboard writes need the user
    // activation); closing returns focus to the More trigger.
    // "Comment (N)" when the overflowing row moves the Comment entry into More.
    // In comment mode it cancels, like Esc (Conf App division, 2026-12-11).
    moreMenuItemLabel(item) {
      if (item !== 'comment' || !this.commentEntry) return MORE_MENU_META[item].label;
      if (this.commentEntry.state.moving) return 'Cancel move';
      if (this.commentEntry.state.placing) return 'Cancel comment';
      const base = this.commentEntry.setup.pins && this.commentEntry.canComment ? 'Comment' : 'Comments';
      return this.commentCount > 0 ? `${base} (${this.commentCount})` : base;
    },
    moreMenuItemDisabled(item) {
      if (item === 'debug') return this.isDownloadingDebug;
      if (item === 'edit') return this.editPending || !!this.editDisabledReason || this.isSavingRename;
      if (item === 'refined') return !this.magicActive && (!this.diagram?.magic || this.magicPending);
      if (item === 'zoom-in' || item === 'zoom-out') {
        const button = this.zoomHeaderTarget?.querySelector(`button[aria-label="${MORE_MENU_META[item].label}"]`);
        return !!button?.disabled;
      }
      return false;
    },
    onMoreMenuSelect(item, close) {
      const where = 'header_more_menu';
      switch (item) {
        case 'comment': {
          close();
          const store = this.commentEntry;
          if (store?.state.moving) store.state.moving = false;
          else if (store?.setup.pins && store.canComment) store.togglePlacing();
          else if (store) store.state.listOpen = !store.state.listOpen;
          return;
        }
        case 'edit': close(); this.edit(); return;
        case 'refined': close(); this.toggleMagic('manual'); return;
        case 'fullscreen': close(); this.fullscreen({ actionLocation: where }); return;
        case 'source': close(); this.openViewSource(where); return;
        case 'connect-mcp': close(); this.openConnectMcpDialog(where); return;
        // The menu stays open so the reader can zoom again.
        case 'zoom-in': this.moreMenuZoom('Zoom in'); return;
        case 'zoom-out': this.moreMenuZoom('Zoom out'); return;
        case 'copy-diagram-link': this.copyDeeplink(where); close(); return;
        case 'export-png': close(); this.openExport(where); return;
        case 'versions': close(); this.showContentVersions(where); return;
        case 'debug': this.onDownloadDebugInfo(close, where); return;
        default:
      }
    },
    onFullscreenHeaderAction(id) {
      const where = 'fullscreen_header';
      switch (id) {
        case 'diagram-link': this.copyDeeplink(where); return;
        case 'export-png': this.openExport(where); return;
        default:
      }
    },
    getCaptureNode() {
      return this.$refs.captureNode ?? null;
    },
    // The reload on the last line aborts an XHR-transported event, so the click
    // goes out on the unload-safe path and the reload waits for it. Production
    // recorded 0 load_failed_retry_clicked against 1 load_failed_retry_resolved
    // on 2026-08-23 with the fire-and-forget call this replaces. A blocked or
    // failing beacon must never strand the user on the panel, hence the catch.
    async retry() {
      const attempt = startRetryMarker(this.retryMarkerKey);
      try {
        await trackAnalyticsEventBeforeUnload('load_failed_retry_clicked', {
          feature_area: 'macro',
          surface: loadFailedSurface(window.forgeGlobal?.forgeContext),
          macro_type: this.diagramType,
          content_id: String(this.failedCustomContentId ?? ''),
          retry_attempt: attempt,
        });
      } catch (e) {
        console.error('[analytics] retry click tracking failed', e);
      }
      reloadViewer();
    },
    // Runs on the OTHER side of that reload. Without it the panel's own
    // impression count cannot separate a transient content-fetch failure from
    // a diagram that is permanently unavailable.
    reportRetryOutcome(outcome) {
      if (this.retryOutcomeEmitted) {
        return;
      }
      const marker = readRetryMarker(this.retryMarkerKey);
      if (!marker || !marker.pending) {
        return;
      }
      this.retryOutcomeEmitted = true;
      trackAnalyticsEvent('load_failed_retry_resolved', {
        feature_area: 'macro',
        surface: loadFailedSurface(window.forgeGlobal?.forgeContext),
        macro_type: this.diagramType,
        content_id: String(this.failedCustomContentId ?? ''),
        retry_attempt: marker.attempt,
        retry_outcome: outcome,
      });
      if (outcome === 'recovered') {
        clearRetryMarker(this.retryMarkerKey);
      } else {
        // Keep the attempt count: the next click on this macro is attempt N+1.
        settleRetryMarker(this.retryMarkerKey);
      }
    },
    async contactSupport() {
      const contentId = this.failedCustomContentId ?? '(unknown)';
      const ctx = window.forgeGlobal?.forgeContext ?? {};
      const extension = ctx?.extension ?? {};
      const payload = [
        "ZenUML couldn't display a diagram",
        `Custom content ID: ${contentId}`,
        `Page ID: ${extension?.content?.id ?? '(unknown)'}`,
        `Macro UUID: ${ctx?.localId ?? '(unknown)'}`,
        `Space key: ${getSpaceKey() || '(unknown)'}`,
        `Client domain: ${getClientDomain() || '(unknown)'}`,
        `Module key: ${ctx?.moduleKey ?? '(unknown)'}`,
        `App version: ${import.meta.env.VITE_APP_VERSION ?? '(unknown)'} (${import.meta.env.PRODUCT_TYPE ?? '(unknown)'})`,
        `Forge environment: ${ctx?.environmentType ?? ctx?.environment?.type ?? '(unknown)'}`,
        `Cloud ID: ${ctx?.cloudId ?? '(unknown)'}`,
        `Direct fetch status: ${this.loadError?.directFetchStatus ?? '(unknown)'}`,
        `Load error HTTP status: ${this.loadError?.httpStatus ?? '(unknown)'}`,
        `Load error code: ${this.loadError?.errorCode ?? '(unknown)'}`,
        `Load error class: ${this.loadError?.errorClass ?? '(unknown)'}`,
      ].join('\n');
      const ok = await this.copyToClipboard(payload);
      toast({
        message: ok
          ? 'Diagnostic info copied — paste into your ticket'
          : `Couldn't auto-copy. Content ID: ${contentId}`,
        duration: ok ? 6000 : 8000,
      });
      trackEvent('support_link_clicked', 'click', 'load_failed_generic', {
        content_id: String(this.failedCustomContentId ?? ''),
      });
      await new Promise(resolve => setTimeout(resolve, 1500));
      openUrl(SUPPORT_PORTAL_URL);
    },
    edit() {
      if (this.editPending) return;
      if (this.pageEditAnswer) {
        this.afterPageEditAnswer().then((allowed) => allowed && this.edit());
        return;
      }
      trackEvent('edit', 'click', 'editing');
      EventBus.$emit('edit');
    },
    // A click on Edit or rename while this load's answer is still pending
    // waits for it: "no" removes the control and says why; "yes" or a failed
    // check goes ahead.
    async afterPageEditAnswer() {
      const answer = await this.pageEditAnswer;
      this.pageEditAnswer = null;
      this.pageEditPermission = answer;
      if (answer !== 'no') return true;
      toast({ message: NO_PAGE_EDIT_PERMISSION_MESSAGE, duration: 5000 });
      return false;
    },
    // ---- Inline title rename ------------------------------------------------
    // State machine: idle -> (click) renaming -> (Enter/blur) saving -> idle.
    // Esc, an unchanged title, or a blank blur go straight back to idle with a
    // viewer_rename_cancelled; a blank Enter stays put with the error state so
    // the user sees why nothing happened. The store's title changes only on a
    // landed write; every other exit leaves it exactly as it was.
    startRename(event) {
      if (!this.canRename || this.isRenaming) return;
      if (this.pageEditAnswer) {
        this.afterPageEditAnswer().then((allowed) => allowed && this.startRename(event));
        return;
      }
      this.renameTrigger = renameTriggerFromClick(event);
      this.renameHadInput = false;
      this.renameHadCopy = false;
      this.renameDraft = visibleDiagramTitle(this.diagram?.title).trim();
      this.renameError = false;
      // The input opens at exactly the title's rendered width (never
      // narrower), so the header — and the fit-content frame around it —
      // does not move on click.
      this.renameMinWidth = this.$refs.titleButton?.offsetWidth || RENAME_INPUT_MIN_WIDTH_PX;
      this.renameInputWidth = this.renameMinWidth;
      this.isRenaming = true;
      this.trackRename('viewer_rename_started');
      this.$nextTick(() => {
        this.updateRenameWidth();
        const el = this.$refs.renameInput;
        if (el) {
          el.focus();
          el.select();
        }
      });
    },
    onRenameInput(e) {
      this.renameDraft = e.target.value;
      this.renameHadInput = true;
      if (this.renameError && this.renameDraft.trim()) this.renameError = false;
      this.$nextTick(this.updateRenameWidth);
    },
    updateRenameWidth() {
      const measure = this.$refs.renameMeasure;
      if (!measure) return;
      // Text width + the input's own horizontal padding and border.
      const measured = measure.scrollWidth + RENAME_INPUT_CHROME_PX;
      this.renameInputWidth = Math.min(RENAME_INPUT_MAX_WIDTH_PX, Math.max(this.renameMinWidth, measured));
    },
    onRenameBlur() {
      // A commit and an Escape both flip these flags before the input leaves
      // the DOM, so the blur that removal fires in some browsers is a no-op.
      if (!this.isRenaming || this.isSavingRename) return;
      if (!this.renameDraft.trim()) {
        this.exitRename('empty');
        return;
      }
      this.commitRename();
    },
    cancelRename() {
      if (!this.isRenaming || this.isSavingRename) return;
      this.exitRename('escape');
    },
    exitRename(reason) {
      this.isRenaming = false;
      this.renameError = false;
      this.renameDraft = '';
      this.trackRename('viewer_rename_cancelled', { rename_exit_reason: reason });
    },
    async commitRename() {
      if (!this.isRenaming || this.isSavingRename) return;
      const next = this.renameDraft.trim();
      const prev = this.diagram?.title?.trim?.() || '';
      if (!next) {
        // Same rule as the editor's Publish button: a diagram needs a title.
        this.renameError = true;
        this.$refs.renameInput?.focus?.();
        return;
      }
      if (next === prev) {
        this.exitRename('unchanged');
        return;
      }
      this.isSavingRename = true;
      this.renameError = false;
      const customContentId = String(this.diagram?.id ?? '');
      let result;
      try {
        result = await renameDiagramTitle({
          customContentId,
          title: next,
          macroType: this.diagramType ?? 'none',
          attribution: this.diagramAttribution,
        });
      } catch (error) {
        result = { ok: false, reason: 'save_error', durationMs: 0, error };
      }
      this.isSavingRename = false;
      this.isRenaming = false;
      this.renameDraft = '';
      if (result.ok) {
        this.$store.dispatch('updateTitle', next);
        this.trackRename('viewer_rename_succeeded', { save_duration_ms: result.durationMs });
        return;
      }
      // gate_blocked: guardEditClick already toasted the duplicate explanation
      // and flipped the viewer into the disabled-Edit state (which also hides
      // this control via canRename) — a second toast would just repeat it.
      if (result.reason !== 'gate_blocked') {
        console.error('rename failed', result.reason, result.error);
        toast({ message: "Couldn't rename the diagram. Try again, or open the editor.", duration: 5000 });
      }
      this.trackRename('viewer_rename_failed', {
        failure_reason: result.reason,
        save_duration_ms: result.durationMs,
      });
    },
    // Fire-and-forget: the diagram never waits on this, and any error means
    // no notice. Full variant only, so other variants skip the flag lookup.
    async resolveLicenseNotice() {
      if (import.meta.env.PRODUCT_TYPE !== 'full') return;
      const requestId = ++this.licenseNoticeRequestId;
      clearTimeout(this.licenseNoticeExpiryTimer);
      try {
        const flagEnabled = await isNoLicenseNoticeEnabled();
        const ctx = forgeGlobal.forgeContext;
        const decision = await evaluateLicenseNotice({
          productType: import.meta.env.PRODUCT_TYPE,
          licenseActive: ctx?.license?.active,
          licenseType: ctx?.license?.type,
          environmentType: ctx?.environmentType,
          mockInactive: readMockLicenseInactive(),
          flagEnabled: flagEnabled === true,
        }, loadLicenseNoticeEvidence);
        if (requestId !== this.licenseNoticeRequestId) return;
        // Context can refresh while the optional backend call is in flight.
        const activeNow = forgeGlobal.forgeContext?.license?.active === true
          && decision.basis !== 'development_mock';
        this.licenseNoticeBasis = activeNow ? null : decision.basis;
        this.licenseNoticeActive = this.licenseNoticeBasis !== null;
        if (this.licenseNoticeBasis === 'marketplace_legacy_free' && decision.expiresAt) {
          this.licenseNoticeExpiryTimer = setTimeout(() => {
            if (requestId !== this.licenseNoticeRequestId) return;
            this.licenseNoticeActive = false;
            this.licenseNoticeBasis = null;
            trackAnalyticsEvent('license_notice_evaluated', {
              feature_area: 'license_notice',
              surface: this.isFullscreenMode ? 'fullscreen' : 'viewer',
              macro_type: this.diagramType ?? 'none',
              license_notice_outcome: 'unknown',
            });
          }, Math.max(0, Date.parse(decision.expiresAt) - Date.now()));
        }
        if (decision.outcome !== 'disabled') {
          const outcome = activeNow ? 'active' : decision.outcome;
          const surface = this.isFullscreenMode ? 'fullscreen' : 'viewer';
          // `shown` repeats are sampled per browser x macro x UTC day.
          const occurrence = outcome === 'shown' ? currentLicenseNoticeOccurrence('evaluated', surface) : {};
          if (occurrence) {
            trackAnalyticsEvent('license_notice_evaluated', {
              feature_area: 'license_notice',
              surface,
              macro_type: this.diagramType ?? 'none',
              license_notice_outcome: outcome,
              ...(this.licenseNoticeBasis ? { license_notice_basis: this.licenseNoticeBasis } : {}),
              ...occurrence,
            });
          }
        }
      } catch {
        if (requestId !== this.licenseNoticeRequestId) return;
        this.licenseNoticeActive = false;
        this.licenseNoticeBasis = null;
        trackAnalyticsEvent('license_notice_evaluated', {
          feature_area: 'license_notice',
          surface: this.isFullscreenMode ? 'fullscreen' : 'viewer',
          macro_type: this.diagramType ?? 'none',
          license_notice_outcome: 'unavailable',
        });
      }
    },
    // Lite per-site enforcement. Fire-and-forget after mount, so the diagram
    // never waits on it; any failure means no notice. The server decides
    // (`enforcement.effects.watermark`): no count or clock check here.
    async resolveSiteEnforcementNotice() {
      if (import.meta.env.PRODUCT_TYPE !== 'lite') return;
      const requestId = ++this.licenseNoticeRequestId;
      try {
        const { useCustomerSuccessService } = await import('@/composables/useCustomerSuccessService');
        const customerSuccess = useCustomerSuccessService();
        await customerSuccess.initialize();
        if (requestId !== this.licenseNoticeRequestId) return;
        // Item 236: a cancelled free Lite subscription outranks the space
        // limit (the app itself is about to go). No watermark; the reader can
        // close it for 3 days per site, and then the limit notice may show.
        const liteRecord = customerSuccess.liteLicenceInactive?.value;
        if (liteRecord && !isLiteLicenceInactiveDismissed()) {
          this.siteNotice = null;
          this.liteLicenceNotice = { predictedUninstall: liteRecord.predictedUninstall };
          this.licenseNoticeBasis = 'lite_licence_inactive';
          this.licenseNoticeActive = true;
          return;
        }
        const notice = siteEnforcementNotice({
          productType: import.meta.env.PRODUCT_TYPE,
          enforcement: customerSuccess.siteEnforcement.value,
        });
        if (!notice) return;
        this.siteNotice = { count: notice.count, limit: notice.limit, stage: notice.stage };
        this.licenseNoticeBasis = notice.basis;
        this.licenseNoticeActive = true;
        // No `license_notice_evaluated` here: the only outcome is `shown`, and
        // the watermark and strip render under one condition, so the strip's
        // `license_notice_shown` (with enforcement_stage and macro_count) is the
        // exposure event. The duplicate was ~5,000 events a day (2026-11-18).
      } catch {
        if (requestId !== this.licenseNoticeRequestId) return;
        this.siteNotice = null;
        this.liteLicenceNotice = null;
        this.licenseNoticeActive = false;
        this.licenseNoticeBasis = null;
      }
    },
    dismissLiteLicenceNotice() {
      // The strip already stored the 3-day dismissal for this site.
      this.liteLicenceNotice = null;
      this.licenseNoticeActive = false;
      this.licenseNoticeBasis = null;
    },
    trackRename(eventName, extra = {}) {
      const id = String(this.diagram?.id ?? '');
      trackAnalyticsEvent(eventName, {
        feature_area: 'macro',
        surface: 'viewer',
        macro_type: this.diagramType ?? 'none',
        custom_content_id: id,
        content_id: id,
        rename_trigger: this.renameTrigger,
        had_input: this.renameHadInput,
        had_copy: this.renameHadCopy,
        ...extra,
      });
    },
    // The Source button is a toggle: a second click closes the panel it opened
    // (Fullscreen Viewer v2). Only the opening half is tracked —
    // `viewer_source_opened` still counts one event per open, so the toggle
    // does not change what the funnel measures.
    toggleViewSource() {
      if (this.showSourcePanel) {
        this.showSourcePanel = false;
        return;
      }
      this.openViewSource();
    },
    // View Source panel (#333). Uses in-memory diagram DSL — no refetch.
    // Available to all viewers; do not gate on edit permission.
    openViewSource(actionLocation) {
      this.showSourcePanel = true;
      trackAnalyticsEvent('viewer_source_opened', {
        feature_area: 'macro',
        surface: 'viewer',
        macro_type: this.diagramType ?? 'none',
        is_fullscreen: !!this.isFullscreenMode,
        ...(actionLocation ? { action_location: actionLocation } : {}),
      });
    },
    onViewSourceCopied() {
      const attribution = recordSuccessfulCopyAttribution({
        customContentId: getForgeCustomContentId(),
        source: 'view_source',
      });
      trackAnalyticsEvent('viewer_source_copied', {
        feature_area: 'macro',
        surface: 'viewer',
        macro_type: this.diagramType ?? 'none',
        outcome: 'copied',
        copy_source: 'view_source',
        ...(attribution ? { copy_id: attribution.copy_id } : {}),
      });
    },
    // Connect-to-Agent affordance (design §5.1, §9): kicks off this mount's
    // local session state, then reuses the EXISTING, unmodified Fullscreen
    // open path (EventBus 'fullscreen' -> forgeIndex.ts's openModal). Forge
    // opens Fullscreen as a SEPARATE modal iframe (confirmed by onClose's
    // location.reload() on the underlying macro) — that iframe re-boots this
    // same component fresh, with its OWN useAgentLinkSession() instance. Real
    // state continuity across that boundary (so the rail shows the token this
    // click minted) is handled by sessionHandoff.ts's localStorage handoff +
    // this mount's own hydrateFrom() call above — see that file's header
    // comment for the fix and its same-origin assumption; see
    // docs/superpowers/specs/2026-07-08-live-agent-link-design.md §4.3.
    // Connect MCP (headless only in the first release — see
    // connectInstructions.ts RELAY_SESSIONS_ENABLED): nothing to mint, so the
    // dialog only shows the setup command and a prompt naming this diagram.
    connectMcpAnalytics(extra = {}) {
      return {
        feature_area: 'agent_link',
        surface: this.isFullscreenMode ? 'fullscreen' : 'viewer',
        macro_type: this.diagramType ?? 'none',
        mcp_mode: 'headless',
        ...extra,
      };
    },
    openConnectMcpDialog(where = 'toolbar') {
      if (this.showConnectMcpDialog) return;
      this.showConnectMcpDialog = true;
      this.connectMcpOpenedAt = Date.now();
      this.connectMcpClient = rememberedMcpClient();
      // The header button passes 'toolbar', the More menu 'header_more_menu',
      // the promo card its placement. Until 2026-12 a header-button open sent
      // no placement at all, so toolbar opens could not be told from the rest.
      this.connectMcpOpenPlacement = where === 'header_more_menu' ? 'more_menu' : where;
      trackAnalyticsEvent('agent_link_mcp_dialog_opened', this.connectMcpDialogAnalytics({
        mcp_client_choice: this.connectMcpClient,
        mcp_button_reveal: this.connectMcpEffectiveReveal,
        ...(where === 'header_more_menu' ? { action_location: where } : {}),
      }));
    },
    // Dialog events: the base props plus where this dialog was opened from.
    connectMcpDialogAnalytics(extra = {}) {
      return this.connectMcpAnalytics({
        ...(this.connectMcpOpenPlacement ? { mcp_button_placement: this.connectMcpOpenPlacement } : {}),
        ...extra,
      });
    },
    onMcpPromoCta(placement) {
      this.mcpPromoHidden = true;
      this.openConnectMcpDialog(placement);
    },
    onMcpPromoDismiss(placement) {
      this.mcpPromoHidden = true;
      this.mcpPromoState?.dismiss();
      trackAnalyticsEvent('agent_link_mcp_promo_dismissed', this.connectMcpAnalytics({
        mcp_button_placement: placement,
      }));
    },
    closeConnectMcpDialog(source = 'close_button') {
      if (!this.showConnectMcpDialog) return;
      this.showConnectMcpDialog = false;
      trackAnalyticsEvent('agent_link_mcp_dialog_closed', this.connectMcpDialogAnalytics({
        dwell_ms: Date.now() - this.connectMcpOpenedAt,
        mcp_close_source: source,
        mcp_client_choice: this.connectMcpClient,
      }));
    },
    onConnectMcpClientSelected(client) {
      this.connectMcpClient = client;
      trackAnalyticsEvent('agent_link_mcp_client_selected', this.connectMcpDialogAnalytics({ mcp_client_choice: client }));
    },
    onConnectMcpInstall(client) {
      this.mcpPromoState?.markEngaged();
      trackAnalyticsEvent('agent_link_mcp_install_clicked', this.connectMcpDialogAnalytics({ mcp_client_choice: client }));
    },
    onConnectMcpCopied(target, ok, client = this.connectMcpClient) {
      if (ok) {
        this.mcpPromoState?.markEngaged();
        this.mcpPromoHidden = true;
      }
      trackAnalyticsEvent('agent_link_mcp_dialog_copied', this.connectMcpDialogAnalytics({
        mcp_copy_target: target,
        mcp_client_choice: client,
        outcome: ok ? 'copied' : 'clipboard_failed',
      }));
    },
    onAgentLinkDisconnect() {
      this.agentLinkSession?.disconnect('user');
    },
    // Track G: "Revoke & re-link" — closes the current (possibly suspended
    // or stuck-with-a-dead-agent) session and immediately mints a fresh one.
    onAgentLinkRevoke() {
      this.agentLinkSession?.revokeAndRelink();
    },
    // Track H: "Reconnect" from the terminal (closed) notice — mints a fresh
    // session after an explicit Disconnect or TTL expiry. revokeAndRelink()
    // force-resets to 'idle' then startConnect()s, so it works even from the
    // absorbing 'closed' terminal state (a plain startConnect() would no-op).
    onAgentLinkReconnect() {
      this.agentLinkSession?.revokeAndRelink();
    },
    // Live Agent Link render fix: an agent's update_diagram op PERSISTS via
    // the Forge bridge (writeDiagram -> saveCustomContentV2), but that write
    // does nothing to the currently-mounted Vue app's state — nobody re-reads
    // Confluence after the initial load. The macro only redraws when
    // store.state.diagram.{code,mermaidCode,plantUmlCode} changes (see
    // Sequence.vue/Mermaid.vue/PlantUml.vue's `watch` on that field), which is
    // exactly the mechanism the in-app code editor uses (Editor.vue's
    // onEditorCodeChange: store.dispatch(getStoreUpdateAction(diagramType), newCode)).
    // Mirror that here so a relay-driven edit renders live, without a reload.
    applyAgentDiagramUpdate(dsl, macroType) {
      const type = macroType || this.diagramType;
      this.$store.dispatch(getStoreUpdateAction(type), dsl);
      // Track F: signal the composable once the COMPLETE new diagram has
      // actually painted (next tick after the store change the viewer watches),
      // so it clears the "thinking" overlay exactly when the new diagram is on
      // screen — never before — and measures a real view-layer render_ms.
      this.$nextTick(() => this.agentLinkSession?.notifyRenderSettled());
    },
    /**
     * Export PNG's entry point. The dialog needs room the inline macro does not
     * have: the iframe is 564x256 on production page 2774138946, which leaves
     * the annotation controls in a 24px scroller over 312px of form. Rendering
     * it in flow grows the iframe but then pushes the preview out of the
     * viewport while those controls are edited, so the dialog opens on the
     * surface that has room. In Fullscreen it is already there — open it in
     * place rather than nesting another modal.
     */
    // Once. A later re-render (or the fallback timer firing after the event)
    // must not reopen a dialog the user has closed.
    openExportOnce() {
      if (this.exportAutoOpened) return;
      this.exportAutoOpened = true;
      this.exportPreviewReady = true;
      EventBus.$off('diagramLoaded', this.onDiagramLoadedOpenExport);
      EventBus.$off('viewerRenderSettled', this.onDiagramLoadedOpenExport);
      if (this.exportAutoOpenTimer) {
        clearTimeout(this.exportAutoOpenTimer);
        this.exportAutoOpenTimer = null;
      }
      this.showExportModal = true;
    },
    onDiagramLoadedOpenExport() {
      this.openExportOnce();
    },
    /**
     * An export-entry modal exists only to host the dialog. The route skips the
     * fullscreen-viewer paywall (the user pressed Export PNG, which is ungated
     * inline), so leaving the fullscreen viewer standing behind a dismissed
     * dialog would hand a saturated Lite space a free read-only fullscreen
     * viewer — exactly what that gate protects. Dismissing the dialog therefore
     * leaves the modal. A dialog the user opened by hand inside Fullscreen just
     * closes.
     */
    onExportModalClose() {
      this.showExportModal = false;
      if (this.isExportEntryModal) {
        // A close before either readiness signal fired must permanently
        // cancel the auto-open, not just hide the dialog once — otherwise a
        // 'diagramLoaded'/'viewerRenderSettled' event still in flight (or the
        // fallback timer) reopens the dialog the user just dismissed.
        this.exportAutoOpened = true;
        EventBus.$off('diagramLoaded', this.onDiagramLoadedOpenExport);
        EventBus.$off('viewerRenderSettled', this.onDiagramLoadedOpenExport);
        if (this.exportAutoOpenTimer) {
          clearTimeout(this.exportAutoOpenTimer);
          this.exportAutoOpenTimer = null;
        }
        EventBus.$emit('closeFullscreen');
      }
    },
    openExport(actionLocation) {
      if (this.isFullscreenMode) {
        this.showExportModal = true;
        return;
      }
      this.fullscreen({ openExport: true, actionLocation });
    },
    fullscreen(options = {}) {
      const openExport = options.openExport === true;
      trackEvent('fullscreen', 'click', 'viewing');
      trackAnalyticsEvent('fullscreen_opened', {
        feature_area: 'macro',
        surface: 'viewer',
        macro_type: this.diagramType ?? 'none',
        entry_point: openExport ? 'export' : 'page_view',
        ...(options.actionLocation ? { action_location: options.actionLocation } : {}),
      });
      // Single-argument emit on the ordinary path: every existing listener and
      // test treats `fullscreen` as a bare signal.
      if (openExport) {
        EventBus.$emit('fullscreen', { openExport: true });
      } else {
        EventBus.$emit('fullscreen');
      }
    },
    showContentVersions(actionLocation) {
      if (actionLocation) trackEvent('show_content_versions', 'click', 'viewing', { action_location: actionLocation });
      else trackEvent('show_content_versions', 'click', 'viewing');
      if (!isValidCustomContentId(this.diagram.id)) {
        toast({ message: 'Version history unavailable', duration: 2000 });
        return;
      }
      this.versionsRequest++;
    },
    copyToClipboard(text) {
      return writeClipboard(text);
    },
    // Mints and copies the bare embed deeplink (task 6). Fires
    // deeplink_copied ONCE per click, in a finally block, after the terminal
    // outcome is known: 'copied' = clipboard write succeeded,
    // 'clipboard_failed' = the write itself returned false or threw,
    // 'unavailable' = the link couldn't even be minted (no host/contentId,
    // or cloudId unresolved) — three silent-failure paths that used to fire
    // the exact same event as success. cloudId comes from the Forge context
    // (getContext() memoizes and degrades to an unresolvable standalone
    // context outside Forge — see forgeGlobal.ts); contentId is the
    // diagram's custom content id, already gated present by the template's
    // isCustomContent check.
    async copyDeeplink(linkSource = 'header_more_menu') {
      let outcome;
      try {
        const host = this.deeplinkHost;
        const contentId = this.diagram.id;
        if (!host || !contentId) {
          outcome = 'unavailable';
          toast({ message: 'Diagram link not available', duration: 2000 });
          return;
        }
        const ctx = await getContext();
        const cloudId = ctx?.cloudId;
        if (!cloudId) {
          outcome = 'unavailable';
          toast({ message: 'Diagram link not available', duration: 2000 });
          return;
        }
        const url = buildEmbedDeeplink(host, cloudId, String(contentId));
        const ok = await this.copyToClipboard(url);
        outcome = ok ? 'copied' : 'clipboard_failed';
        toast({ message: ok ? 'Diagram link copied to clipboard' : 'Failed to copy diagram link', duration: 2000 });
      } catch (error) {
        console.error('copyDeeplink failed', error);
        outcome = 'clipboard_failed';
        toast({ message: 'Failed to copy diagram link', duration: 2000 });
      } finally {
        trackAnalyticsEvent('deeplink_copied', {
          feature_area: 'macro',
          surface: this.isFullscreenMode ? 'fullscreen' : 'viewer',
          macro_type: this.diagramType ?? 'none',
          link_source: linkSource,
          outcome,
        });
      }
    },
    async onDownloadDebugInfo(closeMenu, actionLocation) {
      if (this.isDownloadingDebug) return;
      this.isDownloadingDebug = true;
      try {
        const apRequest = (url) => globals.apWrapper.request(url);
        const { bundle, serialisedSize } = await buildAndDownloadDebugBundle(
          { diagram: this.diagram, diagramType: this.diagramType },
          {
            apRequest,
            getCustomContentId: () => globals.apWrapper.getMacroData().then(m => m?.customContentId ?? null),
            getMacroUuid:       () => globals.apWrapper.getMacroData().then(m => m?.uuid ?? null),
          },
        );
        trackEvent('debug_bundle_downloaded', 'click', this.diagramType, debugBundleDownloadedProps(bundle, serialisedSize, actionLocation));
      } catch (err) {
        console.error('[debug-bundle] failed', err);
        toast({ message: 'Could not produce debug bundle. Please retry.', duration: 3000 });
      } finally {
        this.isDownloadingDebug = false;
        if (typeof closeMenu === 'function') closeMenu();
      }
    },
    // Page-URL lookup for copyLink.
    // Dynamic import keeps the standalone (non-Forge) preview harness from
    // breaking at module load. Returns '' (not a throw) when the page has no
    // usable base+webui links; throws only on a failed lookup request.
    async resolvePageUrl(pageId) {
      const { requestConfluence } = await import('@forge/bridge');
      const res = await requestConfluence(`/wiki/api/v2/pages/${pageId}`);
      if (!res.ok) throw new Error(`Page lookup failed: ${res.status}`);
      const page = await res.json();
      const base = page._links?.base || '';
      const webui = page._links?.webui || '';
      return (base && webui) ? `${base}${webui}` : '';
    },
    async copyLink(actionLocation) {
      if (actionLocation) trackEvent('copy_link', 'click', 'viewing', { action_location: actionLocation });
      else trackEvent('copy_link', 'click', 'viewing');
      try {
        const pageId = window.forgeGlobal?.forgeContext?.extension?.content?.id;
        if (!pageId) { toast({ message: 'Link not available', duration: 2000 }); return; }
        const url = await this.resolvePageUrl(pageId);
        if (!url) { toast({ message: 'Link not available', duration: 2000 }); return; }
        const ok = await this.copyToClipboard(url);
        toast({ message: ok ? 'Link copied to clipboard' : 'Failed to copy link', duration: 2000 });
      } catch (error) {
        console.error('copyLink failed', error);
        toast({ message: 'Failed to copy link', duration: 2000 });
      }
    },
  },
}
</script>

<style scoped>
/* ----- chrome-less viewer surface --------------------------------------- */
.viewer-frame {
  /* DESIGN.md tokens are not loaded globally in this viewer. Keep scoped,
     documented fallbacks so the Magic controls resolve in Forge and Storybook. */
  --magic-primary: var(--color-blue-600, #2563EB);
  --magic-primary-hover: var(--color-blue-700, #1D4ED8);
  --magic-surface: var(--bg1, #FFFFFF);
  --magic-subtle: var(--gray-50, #F9FAFB);
  --magic-hover: var(--gray-100, #F3F4F6);
  --magic-border: var(--gray-200, #E5E7EB);
  --magic-border-strong: var(--gray-300, #D1D5DB);
  --magic-text: var(--gray-700, #374151);
  --magic-text-soft: var(--gray-600, #4B5563);
  --magic-on-primary: var(--fg-on-primary, #FFFFFF);
  --magic-danger: var(--color-danger, #CA3521);
  --magic-radius: var(--radius-md, 6px);
  position: relative;
  display: block;
  background: #fff;
  border: 1px solid #E5E7EB;
  border-radius: 8px;
  overflow: hidden;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.06);
}
.viewer-frame--auto { width: fit-content; margin-left: auto; margin-right: auto; }
/* A header menu (More) is taller than a short diagram's card and,
   on a narrow card, wider than the space left of its trigger. While one is
   open the frame stops clipping so the menu shows whole; the header keeps the
   frame's top corners (its own radius below). */
.viewer-frame--menu-open { overflow: visible; }
.viewer-frame--content-pending .viewer-top-actions { visibility: hidden; }
.viewer-frame--wide { width: 100%; }
/* Connect MCP dialog open (inline): the dialog overlays .viewer-frame, so give
   the frame room for it. Inline autoResize then grows the Forge iframe; the
   frame shrinks back when the dialog closes. */
.viewer-frame--connect-mcp { min-height: 540px; min-width: min(540px, 100%); }

/* Fullscreen modal gets the whole browser viewport (Forge's autoResize is
   disabled there — see forgeIndex.ts), but .viewer-frame itself has no height
   rule, so a diagram shorter than the window left most of the screen a bare
   void beneath it (spotted once the View Source panel was fixed to actually
   fill that same viewport — the mismatch between a full-height panel and a
   content-height diagram card became visible). min-height ties the frame to
   the viewport; the flex chain lets .viewer-canvas absorb the extra space and
   center its (possibly short) diagram in it, without touching isWide's own
   width math above. */
/* MCP promo corner card (Fullscreen): bottom-left over the canvas, below
   dialogs (ConnectMcpDialog overlay is z-index 6). */
.viewer-mcp-promo-card {
  position: fixed;
  left: 24px;
  bottom: 24px;
  z-index: 5;
}
.viewer-frame--fullscreen {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
}
/* height:100% here would need a DEFINITE height on .viewer-body, but
   min-height alone never makes a flex container's resolved size definite for
   percentage-resolution purposes — .viewer-surface's height would compute to
   auto and the centering below would never engage. Flex the whole chain
   instead so each level's size comes from layout, not a percentage. */
.viewer-frame--fullscreen .viewer-body { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; }
.viewer-frame--fullscreen .viewer-surface { flex: 1 1 auto; display: flex; flex-direction: column; min-height: 0; }
.viewer-frame--fullscreen .viewer-canvas { flex: 1 1 auto; display: flex; flex-direction: column; justify-content: center; min-height: 0; }

/* ----- Fullscreen Viewer v2 ---------------------------------------------
   Fullscreen is the surface where the diagram is the whole point, so its
   chrome is designed rather than borrowed from the inline macro: a solid
   56px header that always shows its actions, and the design system's cream
   dot-grid canvas (--canvas-bg / --canvas-dot in colors_and_type.css; the
   same pair Workspace.vue already paints in the editor) instead of the flat
   white that made the diagram look like it had failed to load.

   The ZenUML embed itself is deliberately untouched: @zenuml/core renders
   the frame, its own bottom toolbar and the watermark as one unit, and this
   redesign only changes what surrounds it and how much room it gets.

   Everything here is scoped to --fullscreen. The inline macro's hover-quiet
   chrome (transparent border, actions at opacity 0) is correct in a
   Confluence page and is not changed. */
.viewer-frame--fullscreen .viewer-edge-top {
  flex-shrink: 0;
  height: 56px;
  padding: 0 20px;
  border-bottom-color: #E5E7EB;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.06);
  /* Above the canvas, so the header's shadow falls onto the dot grid. */
  position: relative;
  z-index: 2;
}
/* Hover-to-reveal is an inline-macro affordance — it keeps a page of macros
   quiet. In fullscreen the user opened this surface to act on the diagram,
   and there is no page to keep quiet, so the actions are always present
   (the reveal rule below is scoped to non-fullscreen frames). */
.viewer-frame--fullscreen .viewer-title {
  font-size: 16px;
}
/* The design's header row is 12px-gapped; the inline macro's tighter 10px is
   tuned for a row with no chip in it. */
.viewer-frame--fullscreen .viewer-title-area {
  gap: 12px;
}

/* .viewer-frame--auto sizes the frame to fit-content, which in fullscreen made
   it as wide as the diagram — leaving the rest of the window bare (the
   min-height rule above fixed the same thing vertically). That was survivable
   while the frame was white on white; a canvas has to reach the edges or it
   reads as a stripe down the middle. The diagram keeps its centered position
   below, now against a canvas that owns the whole surface. */
.viewer-frame--fullscreen { width: 100%; }

/* Export PNG opens a separate fullscreen host so the annotation workspace has
   room. Preserve the natural text-diagram card from the preceding inline view
   in that host; Graph uses its own rendered-box metadata and is unaffected. */
.viewer-frame--export-entry:not(.viewer-frame--wide) {
  width: fit-content;
}
.viewer-frame--export-entry:not(.viewer-frame--wide) .screen-capture-content {
  width: fit-content;
  max-width: none;
}
.viewer-frame--export-entry:not(.viewer-frame--wide) :deep(.zenuml > div) {
  min-width: 0;
}
.viewer-frame--export-entry:not(.viewer-frame--wide) :deep(.plantuml-render > svg) {
  min-width: 0;
}

.viewer-frame--fullscreen .viewer-canvas {
  padding: 24px;
  align-items: center;
  background-color: #F8F7F4;
  background-image: radial-gradient(circle, #D0CEC7 1px, transparent 1px);
  background-size: 20px 20px;
}
/* One column, one width: the diagram and the byline under it share this box,
   which is what puts the byline's right edge on the diagram's right edge.
   1000px is the design's number — the diagram stops growing before the text
   under it becomes a long, hard-to-track line on a wide monitor. */
.viewer-frame--fullscreen .screen-capture-content,
.viewer-frame--fullscreen .viewer-footer-row {
  width: 100%;
  max-width: 1000px;
}
/* See fullscreenUncappedDiagram(). Only the diagram box opts out; .viewer-footer-row
   above keeps the 1000px so the byline stays a readable line. */
.viewer-frame--fullscreen .screen-capture-content--uncapped {
  max-width: none;
}
/* @zenuml/core's root is `inline-block`, so the frame shrink-wraps the diagram.
   Inline that is right — the macro should not claim a page's width it isn't
   using. In fullscreen it left a two-participant diagram as a ~330px card
   pinned to the left of a 1000px column, with the byline's right edge 660px
   away from the diagram's: the column alignment this redesign is built on only
   holds if the frame actually fills the column. Width only — a stretched
   HEIGHT is measurably worse, because @zenuml/core's bottom toolbar does not
   follow the taller frame and a short diagram gets an empty white slab under
   it. Vertical fill belongs in @zenuml/core, not in an override here. */
/* :deep() because these nodes are rendered by @zenuml/core, not by this
   template, so a scoped selector alone never matches them.

   `max-content` rather than `100%`: a diagram wider than the column has to
   stay reachable. @zenuml/core's own wrapper is `overflow: hidden`, so pinning
   its root to the column's width silently cut the right-hand participants off
   with nothing to scroll — the frame is allowed to be as wide as its content,
   and the column scrolls to it. `min-width: 100%` is what makes the narrow
   case fill rather than shrink-wrap. */
.viewer-frame--fullscreen :deep(.zenuml) {
  overflow-x: auto;
}
.viewer-frame--fullscreen :deep(.zenuml > div) {
  display: block;
  width: max-content;
  min-width: 100%;
}
/* Fullscreen ZenUML pans and zooms inside the 1000px column above, but the reader
   looks through the whole canvas. Clipping at the column cut a zoomed diagram off
   at the column's edges while the canvas beside it stayed empty (Clarity replay,
   2026-12-03). The column still sets the opening size and the pan limits; only
   the side clip moves out to the canvas. `.zenuml`'s own overflow is the next
   clipper inside the viewport, so it goes too. Top and bottom still clip at the
   viewport box (the inset's 0), so a tall zoomed diagram never paints over the
   header or the byline row under it. The export-entry host has no interactive
   viewport and keeps the scroll rule above. */
.viewer-frame--fullscreen :deep(.transform-viewport--interactive),
.viewer-frame--fullscreen :deep(.transform-viewport--interactive .zenuml) {
  overflow: visible;
}
.viewer-frame--fullscreen :deep(.transform-viewport--interactive) {
  clip-path: inset(0 -100vw);
}
.viewer-frame--fullscreen .viewer-canvas:has(.transform-viewport--interactive) {
  overflow: hidden;
}
/* PlantUML gets the same treatment as .zenuml above, for the same reason
   (conf-app#626). Normalising the server SVG makes it scale proportionally, but a
   6228px diagram fitted into the column is a correct picture nobody can read. The
   wrapper is allowed to be as wide as the drawing and scrolls to it; `min-width:
   100%` keeps a narrow diagram centered rather than shrink-wrapped. The intrinsic
   width comes from PlantUml.vue, which reads it off the viewBox before the width
   attribute is dropped — without it the SVG would fall back to the 300px CSS
   default here. `justify-content` is reset because a scrolled flex row would otherwise
   center the overflow and make the left edge unreachable.

   Scoped to the EXPORT-ENTRY host, not all of fullscreen: since DiagramViewport
   landed, live fullscreen pans and zooms the diagram instead of scrolling it, and
   the two mechanisms cannot both size the same SVG. Export PNG renders on the
   non-interactive surface (openExport), where no viewport attaches, so 1:1 plus
   scroll is still exactly what the capture needs. */
.viewer-frame--export-entry :deep(.plantuml-render) {
  overflow-x: auto;
  justify-content: flex-start;
}
.viewer-frame--export-entry :deep(.plantuml-render > svg) {
  /* `flex: 0 0 auto` is the part that matters: as a shrinkable flex item the SVG
     would collapse back to the column width and there would be nothing to scroll. */
  flex: 0 0 auto;
  max-width: none;
  width: var(--plantuml-intrinsic-width, 100%);
  min-width: 100%;
  height: auto;
}
/* .viewer-frame--fullscreen .viewer-body (0,2,0) would otherwise outrank
   .viewer-body--with-agent-rail (0,1,0) below and force its Connect-rail row
   back into a column. */
.viewer-frame--fullscreen .viewer-body--with-agent-rail { flex-direction: row; }

/* The Source panel is position:fixed in fullscreen (ViewSourcePanel.vue) —
   out of layout flow — so neither .viewer-frame--auto's fit-content+auto-
   margin centering nor .viewer-frame--wide's width:100% has any way to know
   the panel now covers part of the screen; both centered on the FULL width,
   landing the diagram visibly right of the actually-visible left pane.
   Reserving that same width as padding on the root shrinks the space both
   centering paths compute against, for either case, with one rule. Width
   must match ViewSourcePanel.vue's --fullscreen panel width (min(560px,
   45vw)) — kept as a literal in both files: Vue's scoped-style :root
   rewriting (:root becomes :root[data-v-xxx], which never matches the real
   root element) rules out sharing it via a CSS custom property. */
.generic--source-panel-open .viewer-frame--fullscreen {
  padding-right: min(560px, 45vw);
}

.viewer-surface { position: relative; }

/* ----- Live Agent Link mounting seam (gated, see showAgentLinkPanel) ------
   .viewer-body is a no-op wrapper (default block) when the rail is hidden —
   it changes nothing about layout/sizing for the relay-off / non-fullscreen
   path. It only becomes a two-column row when the Fullscreen Connect rail
   is actually showing. */
.viewer-body--with-agent-rail {
  display: flex;
  align-items: stretch;
  gap: 16px;
}
.viewer-body--with-agent-rail .viewer-surface { flex: 1 1 auto; min-width: 0; }

/* Track H: 316px rail per the design contract. The rail stretches to the row
   height (align-items:stretch above) and ConnectPanel owns its own internal
   scroll + pinned footer, so the aside itself doesn't scroll. */
.agent-link-rail {
  flex: 0 0 316px;
  width: 316px;
  border-left: 1px solid #E5E7EB;
  display: flex;
  min-height: 0;
}
/* Idle: mounted but taking no width — see agentLinkRailReserved(). */
.agent-link-rail--collapsed {
  flex: 0 0 0;
  width: 0;
  border-left: none;
  overflow: hidden;
}

.viewer-edge-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 40px;
  border-radius: 7px 7px 0 0;
  box-sizing: border-box;
  padding: 6px 12px;
  background: #fff;
  border-bottom: 1px solid transparent;
  transition: border-color 200ms ease;
}
.viewer-surface--revealed .viewer-edge-top { border-bottom-color: #E5E7EB; }

.viewer-title-area {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex-shrink: 1;
  margin-right: 12px;
}
.viewer-title {
  font-size: 14px;
  font-weight: 600;
  color: #172B4D;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* An uncapped nowrap title is the header's min-content, and on a fit-content
   (.viewer-frame--auto) frame that widens the card past the page column. The
   cap is the title space the staged layout computed from the column width;
   420px is the pre-measurement fallback (and the old fixed cap). */
.viewer-frame:not(.viewer-frame--fullscreen) .viewer-title {
  max-width: var(--viewer-title-max, 420px);
}
/* Inline title rename. At rest the control is indistinguishable from the
   plain title (same type, same position — negative margins cancel its own
   padding); hover/focus reveal a soft field and the pencil, the same
   #F3F4F6 the ghost action buttons use so the row reads as one system.
   The pencil is faintly visible whenever the surface is hovered (the edges
   are already revealed then) so the affordance is discoverable without
   shouting. */
.viewer-title--editable {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  margin: -3px -6px;
  padding: 3px 6px;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 6px;
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  color: #172B4D;
  text-align: left;
  cursor: text;
  transition: background-color 200ms ease, border-color 200ms ease;
}
.viewer-title--editable:hover,
.viewer-title--editable:focus-visible {
  background: #F3F4F6;
}
.viewer-title--editable:focus-visible {
  outline: 2px solid #0094D9;
  outline-offset: 1px;
}
.viewer-title-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.viewer-title-pencil {
  flex-shrink: 0;
  width: 13px;
  height: 13px;
  color: #6B7280;
  opacity: 0;
  transition: opacity 200ms ease;
}
.viewer-surface--hover .viewer-title-pencil { opacity: 0.45; }
.viewer-title--editable:hover .viewer-title-pencil,
.viewer-title--editable:focus-visible .viewer-title-pencil { opacity: 1; }

.viewer-title-input {
  box-sizing: border-box;
  /* Width is set inline from the measured title (updateRenameWidth); this is
     only the no-measurement fallback. No max-width: 100% here — the negative
     margins make the title-area 12px narrower than the input, so a percentage
     cap resolved against it clipped the last glyph (measured live: style
     333px, rendered 321px). The 420px cap lives in updateRenameWidth. */
  width: 160px;
  margin: -3px -6px;
  padding: 3px 6px;
  background: #fff;
  border: 1px solid #0094D9;
  border-radius: 6px;
  outline: none;
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  color: #172B4D;
  /* An input clips rather than ellipsises; drop the inherited ellipsis so
     the caret and the text scroll normally while editing. */
  text-overflow: clip;
}
.viewer-title-measure {
  position: absolute;
  visibility: hidden;
  pointer-events: none;
  white-space: pre;
  font-size: 14px;
  font-weight: 600;
}
.viewer-title-input::placeholder {
  color: #9CA3AF;
  font-style: italic;
  font-weight: 500;
}
.viewer-title-input--error {
  border-color: #DE350B;
  background: #FFF5F3;
}
.viewer-title-input--saving {
  opacity: 0.6;
  cursor: progress;
}
.viewer-embed-chip {
  flex-shrink: 0;
  padding: 2px 6px;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.05em;
  color: #6B7280;
  background: #F3F4F6;
  border-radius: 4px;
  text-transform: uppercase;
}
/* Variant A — quiet status row. Neutral chip + thin info strip beneath the
   header. The previous amber alert read like a critical error; "recovered"
   is informational, so it should look like metadata, not a warning. */
.viewer-recovered-chip {
  /* Icon + tooltip only (IMPACT-MAP F41): a quiet status, not a label. */
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  padding: 3px;
  color: #6B7280;
  border-radius: 4px;
  outline-offset: 2px;
  cursor: help;
}
.viewer-recovered-chip-icon {
  width: 13px;
  height: 13px;
  flex-shrink: 0;
}
.viewer-recovered-chip:focus-visible {
  outline: 2px solid #6B7280;
}
.viewer-recovered-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 16px 7px 19px;
  background: #F9FAFB;
  border-bottom: 1px solid #E5E7EB;
  color: #4B5563;
  font-size: 12px;
  line-height: 1.4;
}
.viewer-recovered-banner-icon {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
}
.viewer-recovered-banner-hint {
  color: #6B7280;
}

.viewer-top-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  /* The title truncates instead; a squeezed row wrapped "Connect to Agent" onto two lines. */
  flex-shrink: 0;
}
/* Inline reveal, per control: hidden until hover, keyboard focus inside the
   macro, or an open header menu (headerRevealed). The page navigation and a
   pressed Refined toggle stay visible at rest. Opacity only — a hidden control still takes focus, which reveals. */
.viewer-top-actions > * { transition: opacity 200ms ease; }
.viewer-frame:not(.viewer-frame--fullscreen) .viewer-surface:not(.viewer-surface--revealed) .viewer-top-actions > :not(.viewer-header-nav):not(.viewer-refined-toggle--pressed):not(.viewer-act-edit--pinned):not(.viewer-act-connect-mcp--pinned):not(.viewer-act-comment) {
  opacity: 0;
}
/* Diagram comments (Figma 07.10). Comment mode: the title area becomes the
   hint bar; the hint is empty (and takes no room) outside comment mode. */
.viewer-comment-hint { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
.viewer-comment-hint-visible { display: inline-flex; align-items: center; gap: 4px; min-width: 0; overflow: hidden; white-space: nowrap; font-size: 13px; font-weight: 500; color: #0055cc; }
.viewer-comment-hint-icon { width: 16px; height: 16px; flex: none; }
.viewer-comment-hint-visible--strip { display: block; text-overflow: ellipsis; }
.viewer-edge-top--commenting { background: #e9f2ff; }
.viewer-edge-top--commenting .viewer-title-area > :not(.viewer-comment-hint):not(.viewer-comment-hint-visible) { display: none; }
.viewer-comment-strip { display: flex; align-items: center; justify-content: space-between; gap: 12px; height: 32px; box-sizing: border-box; padding: 2px 8px; }
.viewer-comment-strip--commenting { background: #e9f2ff; }
/* Inline order (prototype), in DOM order so Tab follows what is seen:
   Refined, page nav, slot actions, Source, Connect MCP, |, More,
   Edit, Fullscreen. */

.viewer-header-sep {
  flex-shrink: 0;
  width: 1px;
  height: 16px;
  background: #E5E7EB;
}
.viewer-frame--fullscreen .viewer-header-sep { margin: 0 2px; }

.viewer-header-nav {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

/* Inline Refined toggle (pressed = refined layout showing). */
.viewer-refined-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-width: 28px;
  height: 28px;
  box-sizing: border-box;
  padding: 0 8px;
  border: 1px solid var(--magic-border-strong);
  border-radius: var(--magic-radius);
  background: var(--magic-subtle);
  color: var(--magic-primary);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition: opacity 200ms ease, background-color 200ms ease, color 200ms ease;
}
.viewer-refined-toggle--pressed {
  background: var(--magic-primary);
  border-color: var(--magic-primary);
  color: var(--magic-on-primary);
}
.viewer-refined-toggle--pressed:hover { background: var(--magic-primary-hover); }
.viewer-refined-toggle:focus-visible { outline: 2px solid var(--magic-primary); outline-offset: 2px; }
.viewer-refined-toggle:disabled { opacity: .5; cursor: not-allowed; }


.magic-feedback {
  padding: 8px 20px;
  color: var(--magic-danger);
  background: var(--magic-subtle);
  border-bottom: 1px solid var(--magic-border);
  font-size: 12px;
}

.magic-disclosure {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 14px;
  padding: 8px 20px;
  border-bottom: 1px solid var(--magic-border);
  background: var(--magic-subtle);
  color: var(--magic-text);
  font-size: 12px;
}
.magic-layout-feedback { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-left: auto; }
.magic-layout-feedback button {
  min-height: 24px; padding: 2px 8px; border: 1px solid var(--magic-border-strong); border-radius: var(--magic-radius);
  color: var(--magic-text); background: var(--magic-surface);
}
.magic-layout-feedback button[aria-pressed="true"] { color: var(--magic-on-primary); background: var(--magic-primary); border-color: var(--magic-primary); }
.magic-layout-feedback button[aria-pressed="true"]:hover { background: var(--magic-primary-hover); }
.magic-layout-feedback button:focus-visible, .viewer-version-option:focus-visible { outline: 2px solid var(--magic-primary); outline-offset: 2px; }

/* Inline layout survey strip, directly under the header. */
.magic-inline-survey {
  display: flex;
  gap: 6px 10px;
  margin-left: 0;
  padding: 6px 12px;
  background: var(--magic-subtle);
  border-bottom: 1px solid var(--magic-border);
  color: var(--magic-text);
  font-size: 12px;
}
.magic-inline-survey-options { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.magic-inline-survey button { font-family: inherit; font-size: 12px; white-space: nowrap; cursor: pointer; }
.magic-inline-survey-thanks { color: var(--magic-text-soft); }

.viewer-version-switch { display: inline-flex; align-items: stretch; border: 1px solid var(--magic-border-strong); border-radius: var(--magic-radius); overflow: hidden; background: var(--magic-surface); }
.viewer-version-option { display: inline-flex; align-items: center; gap: 5px; padding: 4px 9px; border: 0; background: transparent; color: var(--magic-text-soft); font-family: inherit; font-size: 12px; font-weight: 500; line-height: 1.3; cursor: pointer; transition: background-color 200ms ease, color 200ms ease; }
.viewer-version-option + .viewer-version-option { border-left: 1px solid var(--magic-border-strong); }
.viewer-version-option:hover:not(:disabled):not(.viewer-version-option--selected) { background: var(--magic-hover); }
.viewer-version-option--selected, .viewer-version-option--selected:hover { background: var(--magic-primary); color: var(--magic-on-primary); }
.viewer-version-option--selected:hover { background: var(--magic-primary-hover); }
.viewer-version-magic--available { color: var(--magic-primary); background: var(--magic-subtle); }
.viewer-version-option:disabled { opacity: .5; cursor: not-allowed; }
.viewer-magic-icon { width: 16px; height: 16px; flex: none; }

.viewer-btn-ghost {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  background: transparent;
  color: #374151;
  border: 1px solid transparent;
  border-radius: 6px;
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 200ms ease, color 200ms ease;
}
.viewer-btn-ghost:hover { background: #F3F4F6; color: #111827; }
.viewer-btn-ghost:disabled { opacity: 0.45; cursor: not-allowed; }
.viewer-btn-ghost:disabled:hover { background: transparent; color: #374151; }

.viewer-btn-primary {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  background: #0052CC;
  color: #fff;
  border: none;
  border-radius: 6px;
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 200ms ease;
}
.viewer-btn-primary:hover { background: #0747A6; }
.viewer-btn-primary:active { background: #064395; }

.viewer-icon { width: 16px; height: 16px; }

/* ----- Header buttons (staged-header prototype) ---------------------------
   28px controls in a 40px header (56px in Fullscreen). Icon-only buttons are
   28px squares. */
.viewer-top-actions .viewer-btn-ghost,
.viewer-top-actions .viewer-btn-primary {
  height: 28px;
  box-sizing: border-box;
  justify-content: center;
}
.viewer-top-actions .viewer-btn-ghost { padding: 0 8px; }
.viewer-top-actions .viewer-btn-primary { padding: 0 10px; }
.viewer-top-actions .viewer-btn-ghost:focus-visible { outline: 2px solid #0C66E4; outline-offset: 1px; }
.viewer-top-actions .viewer-btn-primary:focus-visible { outline: 2px solid #0C66E4; outline-offset: 2px; }

/* Inline Source is icon-only at every stage. */
.viewer-frame:not(.viewer-frame--fullscreen) .viewer-act-source {
  min-width: 28px;
  padding: 0;
  color: #6B7280;
}
.viewer-frame:not(.viewer-frame--fullscreen) .viewer-act-source:hover { color: #374151; }
.viewer-frame:not(.viewer-frame--fullscreen) .viewer-act-source .viewer-btn-label { display: none; }

/* Inline Connect MCP keeps its label at stage 0 (it is the one header action a
   viewer has to discover, and an unlabelled icon was missed), and goes
   icon-only from stage 1 with Edit and Refined. */
.viewer-frame:not(.viewer-frame--fullscreen) .viewer-act-connect-mcp { min-width: 28px; color: #6B7280; }
.viewer-frame:not(.viewer-frame--fullscreen) .viewer-act-connect-mcp:hover { color: #374151; }
.viewer-frame[data-stage="1"] .viewer-act-connect-mcp,
.viewer-frame[data-stage="2"] .viewer-act-connect-mcp { width: 28px; padding: 0; }
.viewer-frame[data-stage="1"] .viewer-act-connect-mcp .viewer-btn-label,
.viewer-frame[data-stage="2"] .viewer-act-connect-mcp .viewer-btn-label { display: none; }

/* Staged collapse (data-stage on .viewer-frame, set by updateHeaderStage).
   1: Edit + Refined (+ Connect MCP) → icon. 2: Fullscreen → icon.
   3: Source + Connect MCP move into More. */
.viewer-frame[data-stage="1"] .viewer-act-edit .viewer-btn-label,
.viewer-frame[data-stage="2"] .viewer-act-edit .viewer-btn-label,
.viewer-frame[data-stage="3"] .viewer-act-edit .viewer-btn-label,
.viewer-frame[data-stage="1"] .viewer-refined-toggle .viewer-btn-label,
.viewer-frame[data-stage="2"] .viewer-refined-toggle .viewer-btn-label,
.viewer-frame[data-stage="3"] .viewer-refined-toggle .viewer-btn-label,
.viewer-frame[data-stage="2"] .viewer-act-fullscreen .viewer-btn-label,
.viewer-frame[data-stage="3"] .viewer-act-fullscreen .viewer-btn-label { display: none; }
.viewer-frame[data-stage="1"] .viewer-act-edit,
.viewer-frame[data-stage="2"] .viewer-act-edit,
.viewer-frame[data-stage="3"] .viewer-act-edit,
.viewer-frame[data-stage="2"] .viewer-act-fullscreen,
.viewer-frame[data-stage="3"] .viewer-act-fullscreen { width: 28px; padding: 0; }
.viewer-frame[data-stage="1"] .viewer-refined-toggle,
.viewer-frame[data-stage="2"] .viewer-refined-toggle,
.viewer-frame[data-stage="3"] .viewer-refined-toggle { padding: 0; }
.viewer-frame[data-stage="3"] .viewer-act-source,
.viewer-frame[data-stage="3"] .viewer-act-connect-mcp,
.viewer-frame[data-stage="3"] .viewer-act-sep { display: none; }

/* ----- Fullscreen header actions -----------------------------------------
   Labels by viewport (the modal is the viewport): >= 1280px every action is
   labelled; 1100-1279px only Source and Connect MCP; below 1100px all are
   icon-only and the version switch reads Refined / Original. */
.viewer-fs-act .viewer-icon { color: #6B7280; flex-shrink: 0; }
.viewer-frame--fullscreen .viewer-fs-act { min-width: 28px; padding: 0; }
.viewer-frame--fullscreen .viewer-fs-act .viewer-btn-label { display: none; }
@media (min-width: 1280px) {
  .viewer-frame--fullscreen .viewer-fs-act { padding: 0 8px; }
  .viewer-frame--fullscreen .viewer-fs-act .viewer-btn-label { display: inline; }
}
@media (max-width: 1099px) {
  .viewer-frame--fullscreen .viewer-act-source,
  .viewer-frame--fullscreen .viewer-act-connect-mcp { min-width: 28px; padding: 0; }
  .viewer-frame--fullscreen .viewer-act-source .viewer-btn-label,
  .viewer-frame--fullscreen .viewer-act-connect-mcp .viewer-btn-label,
  .viewer-frame--fullscreen .viewer-version-long { display: none; }
}
.viewer-load-failed {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 44px 24px;
  text-align: center;
  color: #374151;
}

.viewer-lf-icon-wrap {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 48px;
  margin-bottom: 16px;
  background: #F3F4F6;
  border-radius: 50%;
  color: #6B7280;
  flex-shrink: 0;
}

.viewer-lf-icon {
  width: 22px;
  height: 22px;
}

.viewer-lf-heading {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: #111827;
  line-height: 1.3;
}

.viewer-lf-body {
  margin: 8px 0 0;
  max-width: 420px;
  text-align: center;
  font-size: 14px;
  color: #4B5563;
  line-height: 1.55;
}

.viewer-lf-actions {
  display: flex;
  gap: 8px;
  margin-top: 22px;
  flex-wrap: wrap;
  justify-content: center;
}

.viewer-lf-btn-primary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 8px 16px;
  background: #0052CC;
  color: #fff;
  border: none;
  border-radius: 6px;
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.viewer-lf-btn-primary:hover {
  background: #0747A6;
}

.viewer-lf-btn-secondary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 14px;
  background: #fff;
  color: #374151;
  border: 1px solid #D1D5DB;
  border-radius: 6px;
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.viewer-lf-btn-secondary:hover {
  background: #F9FAFB;
}

.viewer-canvas {
  position: relative;
  background: #fff;
  min-height: 64px;
}
.viewer-canvas .screen-capture-content { position: relative; z-index: 0; }
.viewer-canvas .screen-capture-content.w-full { width: 100%; }
/* License notice layering. The capture node is its own stacking context
   (z-index 0), which would pin the zoom card (z-index 2, inside it) UNDER any
   sibling overlay. Only while the notice is on: drop that context so the
   watermark (z-index 1) sits above the diagram but below the zoom card and the
   floating pills (z-index 5), and isolate the canvas so those still cannot
   climb above the header (z-index 2, outside the canvas). */
.viewer-canvas--license-notice { isolation: isolate; }
.viewer-canvas--license-notice .screen-capture-content { z-index: auto; }
/* Zero height: adds nothing to the canvas layout. Its width comes from the
   canvas (never from its children), which is what makes inline-size
   containment safe here — the inline frame is width:fit-content, so the
   same declaration on .viewer-canvas itself would collapse the macro. The
   container name is what the pill's @container rule queries. */
.viewer-canvas-overlay { position: relative; width: 100%; height: 0; container: viewer-canvas / inline-size; }

.viewer-footer-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
}
/* Fullscreen Viewer v2: the byline belongs to the diagram, not to the window.
   It used to be a full-width white bar pinned to the bottom of the viewport,
   which read as a status bar and left it stranded far below a short diagram.
   In flow at the end of the canvas column it sits directly under the unit and
   shares its right edge, because both fill the same 24px-padded content box. */
.viewer-frame--fullscreen .viewer-footer-row {
  position: static;
  flex: 0 0 auto;
}
.viewer-frame--fullscreen .viewer-footer-row :deep(.diagram-attribution) {
  padding: 0;
  justify-content: flex-end;
}
/* The MCP promo card is fixed bottom-left and would cover names there. */
.viewer-frame--fullscreen .viewer-footer-row :deep(.authors) { flex: 0 1 auto; }
.viewer-frame--fullscreen .viewer-footer-row :deep(.list) { left: auto; right: 0; }

.viewer-body--with-sidebar { display: flex; }
.viewer-body:has(> .viewer-comments-sidebar:not(:empty)) { display: flex; }
.viewer-body:has(> .viewer-comments-sidebar:not(:empty)) > .viewer-surface { flex: 1 1 auto; min-width: 0; }
.viewer-comments-sidebar:empty { display: none; }
.viewer-comments-sidebar { flex: none; display: flex; }
.viewer-frame--fullscreen .viewer-body--with-sidebar { flex-direction: row; }
.viewer-body--with-sidebar > .viewer-surface { flex: 1 1 auto; min-width: 0; }
</style>

<!--
  Tailwind's preflight resets h1-h6 to `font-size: inherit; font-weight: inherit`
  and zeros heading/paragraph margins. That clobbers DrawIO Textbox shapes whose
  HTML payload (e.g. `<h1>Heading</h1><p>...</p>`) relies on UA defaults to render
  the heading in bold/larger text. Restore UA defaults inside foreignObjects only.
-->
<style>
.screen-capture-content foreignObject h1,
.screen-capture-content foreignObject h2,
.screen-capture-content foreignObject h3,
.screen-capture-content foreignObject h4,
.screen-capture-content foreignObject h5,
.screen-capture-content foreignObject h6,
.screen-capture-content foreignObject p,
.screen-capture-content foreignObject blockquote {
  font-size: revert;
  font-weight: revert;
  margin: revert;
}
</style>

<style scoped>
.viewer-header-zoom { display: inline-flex; flex: 0 0 auto; }
.viewer-header-zoom:empty { display: none; }
/* The row overflowed even without Edit, Refined and Fullscreen: the zoom
   buttons run from More (#1600 round 4). */
.viewer-header-zoom--spilled { display: none; }
.viewer-frame--fullscreen .viewer-title-area { flex: 1 1 auto; }
.viewer-frame--fullscreen .viewer-top-actions { gap: 6px; }
.viewer-frame--fullscreen .viewer-header-zoom,
.viewer-frame--fullscreen .viewer-act-source,
.viewer-frame--fullscreen .viewer-fs-act--diagram-link,
.viewer-frame--fullscreen .viewer-act-connect-mcp,
.viewer-frame--fullscreen .viewer-act-more { margin-left: 18px; }
.viewer-frame--fullscreen .viewer-header-zoom:first-child { margin-left: 0; }
.viewer-frame--fullscreen .viewer-fs-act { padding: 0 8px; }
.viewer-frame--fullscreen .viewer-fs-act .viewer-btn-label { display: inline; }
/* Source reserves 45vw beside the viewer. Use compact actions in the remaining
   desktop column so the title and every action still fit in the same row. */
.generic--source-panel-open .viewer-frame--fullscreen .viewer-act-source,
.generic--source-panel-open .viewer-frame--fullscreen .viewer-fs-act,
.generic--source-panel-open .viewer-frame--fullscreen .viewer-act-connect-mcp {
  min-width: 28px;
  padding: 0;
}
.generic--source-panel-open .viewer-frame--fullscreen .viewer-btn-label,
.generic--source-panel-open .viewer-frame--fullscreen .viewer-version-long { display: none; }
.viewer-act-edit--pending { visibility: hidden; }
</style>
