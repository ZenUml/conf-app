import React, { useEffect, useRef } from 'react';
import { createApp, defineComponent, h } from 'vue';
import store from '@/model/store2';
import EditorRepairSettings from './EditorRepairSettings.vue';
import RepairSuggestion from './RepairSuggestion.vue';
import { getRepairSession } from './session';

/** Small bridge while the existing OpenAPI editor shell remains React. */
export function OpenApiRepairSettings() {
  const host = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!host.current) return;
    const app = createApp(EditorRepairSettings).use(store);
    app.mount(host.current);
    return () => app.unmount();
  }, []);
  return <span ref={host} className="inline-flex items-center" />;
}
export function OpenApiRepairSuggestion() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!host.current) return;
    const session = getRepairSession(store);
    const app = createApp(defineComponent({ setup: () => () => session.state.candidate
      ? h('div', { style: { position:'absolute', inset:'0 0 0 var(--openapi-repair-left, 50%)', zIndex:5, background:'white' } }, [h(RepairSuggestion)]) : null })).use(store);
    app.mount(host.current);
    return () => app.unmount();
  }, []);
  return <div ref={host} />;
}
