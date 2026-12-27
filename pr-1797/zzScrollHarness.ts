// TEMPORARY, never committed: the product editor shell without the Forge bridge.
import './assets/tailwind.css'
import { mountRoot } from '@/mount-root'
import forgeGlobal from '@/model/globals/forgeGlobal'
import Example from '@/utils/sequence/Example'
import { DiagramType } from '@/model/Diagram/Diagram'
async function boot() {
  forgeGlobal.isForge = false
  ;(window as any).split = true
  const Workspace = (await import('@/components/Workspace.vue')).default
  mountRoot({ diagramType: DiagramType.Mermaid, code: Example.Sequence, mermaidCode: Example.Mermaid, plantUmlCode: Example.PlantUml, isNew: true } as any, Workspace, { autoResize: false })
}
boot()
