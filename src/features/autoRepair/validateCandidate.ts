import { DiagramType } from '@/model/Diagram/Diagram';

export async function validateRepairCandidate(code: string, type: DiagramType): Promise<boolean> {
  if (!code.trim()) return false;
  try {
    switch (type) {
      case DiagramType.Mermaid: return (await (await import('@/utils/mermaid/validate')).validateMermaidSyntax(code)).valid;
      case DiagramType.Sequence: return (await (await import('@/utils/sequence/validate')).validateSequenceSyntax(code)).valid;
      case DiagramType.PlantUml: return (await (await import('@/utils/plantuml/validate')).validatePlantUmlSyntax(code)).valid;
      case DiagramType.OpenApi: return (await (await import('@/utils/openapi/validate')).validateOpenApiSpec(code)).valid;
      default: return false;
    }
  } catch { return false; }
}
