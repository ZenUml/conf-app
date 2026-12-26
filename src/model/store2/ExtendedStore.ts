import { StoreOptions } from 'vuex';
import { RootState} from "@/model/store2/types";
import {DiagramType, NULL_DIAGRAM} from "@/model/Diagram/Diagram";
import globals from "@/model/globals";
import type { DiagramAttribution } from '@/model/DiagramAttribution';
import type { Snapshot } from '@/features/diffViewer/document';

const ExtendedStore: StoreOptions<RootState> = {
  mutations: {
    setViewerLoadState(state: RootState, payload: { viewerLoadState: RootState['viewerLoadState']; loadError?: RootState['loadError'] }) {
      state.viewerLoadState = payload.viewerLoadState;
      state.loadError = payload.loadError ?? null;
    },
    setDiagramAttribution(state: RootState, attribution: DiagramAttribution | null) {
      state.diagramAttribution = attribution;
    },
    updateCode2(state: any, payload: any) {
      state.diagram.code = payload
    },
    // Apply the entire review patch together without initializing a new tab.
    restoreReviewedChanges(state: RootState, patch: Partial<Omit<Snapshot, 'diagramType'>>) {
      Object.assign(state.diagram, patch)
    },
    updateMermaidCode(state: any, payload: any) {
      state.diagram.mermaidCode = payload
    },
    updatePlantUmlCode(state: any, payload: any) {
      state.diagram.plantUmlCode = payload
    },
    updateMarkdownCode(state: any, payload: string) {
      state.diagram.markdownCode = payload;
    },
    updateDiagramType(state: any, payload: any) {
      if (payload === DiagramType.Markdown && state.diagram.markdownCode === undefined) {
        const mermaid = state.diagram.diagramType === DiagramType.Mermaid ? state.diagram.mermaidCode : '';
        // A tilde/backtick run in source must not prematurely close the fence.
        const fence = '`'.repeat(Math.max(3, ...((mermaid || '').match(/`+/g) || []).map((run: string) => run.length + 1)));
        state.diagram.markdownCode = mermaid ? `${fence}mermaid\n${mermaid}\n${fence}\n` : '';
      }
      state.diagram.diagramType = payload
    },
    updateTitle(state: any, payload: any) {
      // OpenAPI mirrors info.title exactly, including whitespace and explicit empty strings.
      state.diagram.title = state.diagram.diagramType === DiagramType.OpenApi ? payload : payload.trim()
    },
    updateMetadata(state: any, payload: any) {
      state.diagram.metadata = payload
    },
    updateError(state: any, payload: any) {
      state.error = payload
    },
    setPublishBlock(state: any, payload: any) {
      state.publishBlock = payload
    },
  },
  actions: {
    updateCode2({commit}: any, payload: any) {
      commit('updateCode2', payload)
    },
    updateMermaidCode({commit}: any, payload: any) {
      commit('updateMermaidCode', payload)
    },
    updatePlantUmlCode({commit}: any, payload: any) {
      commit('updatePlantUmlCode', payload)
    },
    updateMarkdownCode({commit}: any, payload: string) {
      commit('updateMarkdownCode', payload);
    },
    updateDiagramType({commit}: any, payload: DiagramType) {
      commit('updateDiagramType', payload)
    },
    updateTitle({commit}: any, payload: any) {
      commit('updateTitle', payload)
    },
    updateMetadata({commit}: any, payload: any) {
      commit('updateMetadata', payload)
    },
    updateError({commit}: any, payload: any) {
      commit('updateError', payload)
    }
  },
  getters: {
    isDisplayMode: () => globals.apWrapper.isDisplayMode(),
  },
  state: {
    diagram: NULL_DIAGRAM,
    // Flipped true once the viewer's async loadDiagram() has resolved (success
    // OR failure). Lets the embed viewer distinguish "still loading" from
    // "loaded but nothing renderable" (deleted/missing referenced content) so
    // it shows a terminal error instead of spinning forever. Only ForgeEmbedViewer
    // reads it; other viewers ignore it.
    diagramLoadComplete: false,
    viewerLoadState: null,
    loadError: null,
    diagramAttribution: null,
    publishBlock: null,
    error: null,
  }
}

export default ExtendedStore;
