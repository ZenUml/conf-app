/**
 * The page or blog post that holds a custom content record. Content in a blog
 * post carries `blogPostId` and no `pageId`; comparing only `pageId` would
 * treat every blog-hosted diagram as living nowhere.
 */
export function customContentContainerId(
  cc: { pageId?: unknown; blogPostId?: unknown } | null | undefined,
): string | number | undefined {
  const id = cc?.pageId ?? cc?.blogPostId;
  return typeof id === 'string' || typeof id === 'number' ? id : undefined;
}
