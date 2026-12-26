import { useState } from 'react';

export async function classroomApi(path, { method = 'GET', body, signal } = {}) {
  const response = await fetch('/api/v1/' + path, {
    method, signal, credentials: 'same-origin',
    ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const data = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null;
  if (!response.ok) {
    throw Object.assign(new Error(data?.message || 'The request could not be completed.'), { status: response.status });
  }
  return data;
}

export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(action) {
    setBusy(true);
    setError('');
    try { await action(); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return { busy, error, run, clearError: () => setError('') };
}
