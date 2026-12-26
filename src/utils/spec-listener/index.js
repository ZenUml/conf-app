// eslint-disable-next-line
// @ts-ignore
window.specContent = '';

export const updateSpec = (ori) => (...args) => {
  let [spec] = args
  ori(...args)

  window.specContent = spec;
  window.specListeners && window.specListeners.forEach(listener => listener(spec))
}

export default function(system) {
  window.updateSpec = system.specActions.updateSpec;

  return {
    statePlugins: {
      spec: {
        wrapActions: {
          updateSpec
        }
      }
    }
  }
}
