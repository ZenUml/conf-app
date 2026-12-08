import { describe, expect, it } from 'vitest';
import path from 'node:path';
import ts from 'typescript';

// #1250: the related-lookup response is one discriminated union shared with the
// backend. A success always says its lookup outcome; a stale_index failure always
// says which case and which writer. Vitest does not typecheck, so compile a
// virtual consumer with the TypeScript API and check the diagnostics.
describe('RelatedResponse type contract', () => {
  it('requires lookup_outcome on success and stale_reason / index_source on stale_index', () => {
    const fileName = path.resolve(process.cwd(), 'src/services/__related_response_contract__.ts');
    const source = `
      import type { RelatedResponse } from './ArchitectureTokens';
      import type {
        RelatedResponse as BackendRelatedResponse, IndexSource, LookupOutcome, StaleReason,
      } from '../../functions/architecture-tokens/relatedResponse';
      import type {
        ArchitectureTokenIndexSource, ArchitectureTokenLookupOutcome, ArchitectureTokenStaleReason,
      } from '../utils/analytics/catalog';
      const success: RelatedResponse = {
        lookup_outcome: 'indexed', indexedAt: null, contentVersion: null, participants: [],
      };
      const stale: RelatedResponse = {
        indexedAt: null, contentVersion: 3, participants: [], error_kind: 'stale_index',
        stale_reason: 'version_mismatch', live_version: 4, index_source: 'save',
      };
      const unavailable: RelatedResponse = {
        indexedAt: null, contentVersion: null, participants: [], error_kind: 'confluence_unavailable',
      };
      // @ts-expect-error a success must say its lookup outcome
      const noOutcome: RelatedResponse = { indexedAt: null, contentVersion: null, participants: [] };
      // @ts-expect-error a stale_index failure must say which case
      const noReason: RelatedResponse = {
        indexedAt: null, contentVersion: 3, participants: [], error_kind: 'stale_index', index_source: 'save',
      };
      // @ts-expect-error a stale_index failure must say which writer
      const noSource: RelatedResponse = {
        indexedAt: null, contentVersion: 3, participants: [], error_kind: 'stale_index', stale_reason: 'not_in_live_read',
      };
      // frontend and backend use the same type
      const same: BackendRelatedResponse = success as RelatedResponse;
      const sameBack: RelatedResponse = stale as BackendRelatedResponse;
      // the analytics catalog's copies name the same values, both ways
      const reasons: [StaleReason, ArchitectureTokenStaleReason] = [
        '' as ArchitectureTokenStaleReason, '' as StaleReason];
      const sources: [IndexSource, ArchitectureTokenIndexSource] = [
        '' as ArchitectureTokenIndexSource, '' as IndexSource];
      const outcomes: [LookupOutcome, ArchitectureTokenLookupOutcome] = [
        '' as ArchitectureTokenLookupOutcome, '' as LookupOutcome];
      void [success, stale, unavailable, noOutcome, noReason, noSource, same, sameBack, reasons, sources, outcomes];
    `;
    const options: ts.CompilerOptions = {
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Node10,
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      types: [],
    };
    const host = ts.createCompilerHost(options);
    const originalGetSourceFile = host.getSourceFile.bind(host);
    host.getSourceFile = (name, languageVersion, onError, shouldCreateNewSourceFile) =>
      name === fileName
        ? ts.createSourceFile(name, source, languageVersion, true)
        : originalGetSourceFile(name, languageVersion, onError, shouldCreateNewSourceFile);
    const program = ts.createProgram([fileName], options, host);
    // Only the virtual consumer: the imported modules pull in files whose
    // unrelated diagnostics (D1 globals, path aliases) are not this contract.
    const diagnostics = ts.getPreEmitDiagnostics(program, program.getSourceFile(fileName));
    expect(diagnostics.map((diagnostic) =>
      `${diagnostic.code}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`,
    )).toEqual([]);
  });
});
