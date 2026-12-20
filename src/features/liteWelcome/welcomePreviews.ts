type Tone = 'blue' | 'purple' | 'green' | 'gold' | 'neutral'

export interface ExampleDiagram {
  description: string
  height?: number
  boxes: Array<[x: number, y: number, width: number, label: string, tone?: Tone, shape?: 'diamond' | 'pill' | 'database']>
  lines: Array<[path: string, dashed?: boolean]>
  labels?: Array<[x: number, y: number, label: string]>
  groups?: Array<[x: number, y: number, width: number, height: number, tone: Tone]>
}

export const welcomeFlowchart: ExampleDiagram = {
  description: 'Check whether checkout was paid. Ship paid orders and put the rest on hold.',
  height: 118,
  boxes: [
    [9, 43, 86, 'Checkout', 'purple'], [118, 43, 102, 'Paid?', 'purple', 'diamond'],
    [307, 15, 95, 'Ship order', 'purple'], [307, 72, 95, 'On hold', 'purple'],
  ],
  lines: [['M95 61H117'], ['M220 61H244Q251 61 251 54V40Q251 33 259 33H306'], ['M220 61H244Q251 61 251 69V82Q251 90 259 90H306']],
  labels: [[275, 22, 'Yes'], [275, 81, 'No']],
}

export const welcomeArchitecture: ExampleDiagram = {
  description: 'A browser calls the gateway and order API. Orders are stored in the database.',
  height: 118,
  boxes: [
    [8, 52, 76, 'Browser', 'blue'], [111, 52, 81, 'Gateway', 'green'],
    [213, 52, 82, 'Order API', 'purple'], [344, 50, 43, '', 'gold', 'database'],
  ],
  lines: [['M84 70H110'], ['M192 70H212'], ['M295 70H343']],
  labels: [[135, 26, 'Services'], [369, 26, 'Data'], [366, 103, 'Orders']],
  groups: [[102, 7, 204, 103, 'blue'], [326, 7, 81, 103, 'gold']],
}
