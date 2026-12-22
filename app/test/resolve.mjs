// zeus resolves relative imports without an extension; Node does not
import { registerHooks } from 'node:module'

export function register(stubs = {}) {
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier in stubs) {
        return {
          url: `data:text/javascript,${encodeURIComponent(stubs[specifier])}`,
          shortCircuit: true,
        }
      }
      return next(
        specifier.startsWith('../shared/') ? `${specifier}.js` : specifier,
        context
      )
    },
  })
}
