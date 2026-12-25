import Interpreter from 'js-interpreter';

const outputLimit = 12_000;
const supportedGlobals = 'var console = { log: print, error: print, warn: print };';

self.onmessage = ({ data: { source, input } }) => {
  let output = '';
  try {
    const interpreter = new Interpreter(supportedGlobals + '\n' + source, (runtime, global) => {
      runtime.setProperty(global, 'readInput', runtime.createNativeFunction(() => input));
      runtime.setProperty(global, 'print', runtime.createNativeFunction((...values) => {
        const line = values.map(value => String(value)).join(' ');
        if (output.length + line.length + 1 > outputLimit) throw new Error('Output limit exceeded.');
        output += line + '\n';
      }));
    });
    for (let steps = 0; interpreter.step(); steps += 1) {
      if (steps >= 150_000) throw new Error('Execution limit exceeded.');
    }
    self.postMessage({ output });
  } catch (error) {
    self.postMessage({ output, error: error.message });
  }
};
