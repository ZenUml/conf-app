const fs = require("fs");
const file = 'src/components/SyntaxErrorBox.stories.ts';
let fixture = fs.readFileSync(file, 'utf8').split("export const Empty:")[0]
  .replace("import RepairPreview", "import RepairSuggestion from '@/features/autoRepair/RepairSuggestion.vue'\nimport RepairPreview")
  .replace("{ Editor, RepairPreview }", "{ Editor, RepairPreview, RepairSuggestion }")
  .replace("return { lastValidCode", "return { session, lastValidCode")
  .replace('<RepairPreview :code=', '<RepairSuggestion v-if="session.state.candidate" /><RepairPreview v-else :code=');
for (const [name, scenario] of Object.entries({ SingleError:'idle', Ready:'ready', Failed:'failed' })) {
  fixture += 'export const ' + name + ': Story = { decorators: [() => editorFixture("' + scenario + '")],'
    + (name === 'SingleError' ? '' : 'play: async ({canvasElement}) => {await requestFix(canvasElement)}') + ' }\n';
}
fs.writeFileSync(process.argv[2] + '/' + file, fixture)
