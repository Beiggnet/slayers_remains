import type { ComponentProps, ReactNode } from 'react';

interface Props extends ComponentProps<'input'> {
  id: string;
  label: string;
  help: ReactNode;
  error: string | null;
  onTextChange: (text: string) => void;
}

/** Champ de texte avec son aide et son erreur, que le lecteur d'écran lit avec lui. */
export function TextField({ id, label, help, error, onTextChange, ...inputProps }: Props) {
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <input
        {...inputProps}
        id={id}
        type="text"
        onChange={(event) => onTextChange(event.target.value)}
        spellCheck={false}
        aria-invalid={error !== null}
        aria-describedby={error === null ? helpId : `${errorId} ${helpId}`}
      />
      <p id={helpId}>{help}</p>
      {error !== null && (
        <p id={errorId} role="alert">
          {error}
        </p>
      )}
    </>
  );
}
