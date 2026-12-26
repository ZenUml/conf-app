// What leaked work did. Kept on `process`, which the reset file does not restore.
const holder = process as unknown as { leakedWork?: string[] };
export const leakedWork = (holder.leakedWork ??= []);
