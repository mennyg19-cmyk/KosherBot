import { useState } from 'react';
import { pair } from './useHost';

export function PairView({ onPaired }: { onPaired: () => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      await pair(code);
      onPaired();
    } catch (e) {
      setError((e as Error).message);
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="centred">
      <h2>Pair this phone</h2>
      <p>
        On the home PC, run <code>kosher pair</code> and type the 6-digit code here.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <input
          className="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          aria-label="Pairing code"
          placeholder="000000"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
        />
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="primary" disabled={busy || code.length !== 6}>
          Pair
        </button>
      </form>
    </main>
  );
}
