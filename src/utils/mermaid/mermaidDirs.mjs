// Where the build puts Mermaid's runtime files, relative to index.html. The
// same files are copied to both. The second copy has URLs the page has never
// requested, so neither a bad HTTP cache entry nor a failed load that the
// browser remembers can answer for it. Read by the app and by the build.
export const MERMAID_DIRS = ['vendor/mermaid/', 'vendor/mermaid-retry/'];
