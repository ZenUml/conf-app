/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly PRODUCT_TYPE: 'full' | 'lite' | 'diagramly' | 'asyncapi';
  /** Non-default Connect key of a development environment; '' when the variant's fixed key applies. */
  readonly CONNECT_KEY_OVERRIDE: string;
  readonly VITE_REMOTE_BASE_URL_OVERRIDE?: string;
  /** 'true' only in PR dev environment builds: skip the metrics-cache KV (see MacroMetrics.ts). */
  readonly VITE_METRICS_CACHE_DISABLED?: string;
  /** Set only in PR dev environment builds: 'true' when the token is the dev Mixpanel project's, 'false' when there is none (see browserAnalyticsGate.ts). */
  readonly VITE_MIXPANEL_DEV_PROJECT?: string;
  readonly VITE_TITLE_DRAFT_COPY_EXPERIMENT_ENABLED: boolean;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
