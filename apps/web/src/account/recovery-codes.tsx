export function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  return (
    <div className="recovery-codes" role="region" aria-labelledby="recovery-title">
      <h3 id="recovery-title">Códigos de recuperação</h3>
      <p>
        Guarde estes códigos em um lugar seguro. Cada um funciona uma única vez se você perder o acesso ao
        aplicativo.
        <strong> Eles não serão mostrados de novo.</strong>
      </p>
      <ul className="codes">
        {codes.map((c) => (
          <li key={c}>
            <code>{c}</code>
          </li>
        ))}
      </ul>
      <div className="actions">
        <button
          type="button"
          className="secondary"
          onClick={() => void navigator.clipboard?.writeText(codes.join('\n'))}
        >
          Copiar
        </button>
        <button type="button" onClick={onDone}>
          Já guardei
        </button>
      </div>
    </div>
  );
}
