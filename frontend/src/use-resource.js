import { useEffect, useState } from 'react';

export function useResource(load, dependencies = []) {
  const [state, setState] = useState({ pending: true });
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setState({ pending: true });
    load(controller.signal).then(data => {
      if (!controller.signal.aborted) setState({ data });
    }, error => {
      if (!controller.signal.aborted) setState({ error });
    });
    return () => controller.abort();
  }, [...dependencies, version]);
  return { ...state, reload: () => setVersion(value => value + 1) };
}
