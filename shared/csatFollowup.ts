export const CSAT_COMMENT_MAX_LENGTH = 4000;
export const CSAT_EMAIL_MAX_LENGTH = 254;
export const CSAT_REFERENCE_PATTERN = /^CSF-[A-Z0-9]{12}$/;

export function shouldStartCsatConversation(score: number, comment: string): boolean {
  return score <= 2 || comment.trim().length > 0;
}

export function isCsatEmail(email: string): boolean {
  if (email.length > CSAT_EMAIL_MAX_LENGTH) return false;
  const [local, domain, extra] = email.split('@');
  if (!local || !domain || extra !== undefined || local.length > 64
    || local.startsWith('.') || local.endsWith('.') || local.includes('..')
    || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(local)) return false;
  const labels = domain.split('.');
  return labels.length > 1 && labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
}
