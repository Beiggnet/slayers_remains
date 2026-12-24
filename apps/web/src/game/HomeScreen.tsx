import { INVITE_CODE_LENGTH } from '@slayers-remains/shared';
import { type SubmitEvent, useRef, useState } from 'react';
import type { GameSession, SessionState } from './game-session';
import { checkInviteCode, type InviteCodeError } from './invite-code';
import { INVITE_CODE_ERRORS, noticeText } from './messages';

interface Props {
  state: Extract<SessionState, { status: 'HOME' }>;
  session: GameSession;
  /** Gardé par App : le texte doit rester dans le champ après une connexion refusée. */
  codeText: string;
  onCodeTextChange: (text: string) => void;
}

export function HomeScreen({ state, session, codeText, onCodeTextChange }: Props) {
  const { notice, canResume } = state;
  const input = useRef<HTMLInputElement>(null);
  const [inputError, setInputError] = useState<InviteCodeError | null>(null);

  const message = notice && noticeText(notice, canResume);
  const isAboutCode = notice === 'NOT_FOUND' || notice === 'FULL';
  const codeError = inputError ? INVITE_CODE_ERRORS[inputError] : isAboutCode && message;

  function submit(event: SubmitEvent) {
    event.preventDefault();
    const check = checkInviteCode(codeText);
    if ('code' in check) {
      session.join(check.code);
      return;
    }
    setInputError(check.error);
    input.current?.focus();
  }

  return (
    <>
      {message && !isAboutCode && <p role="alert">{message}</p>}

      {canResume && (
        <section>
          <p>Tu as peut-être une partie en cours.</p>
          <button type="button" className="primary" onClick={session.resume}>
            Reprendre la partie
          </button>
          <p>
            Si elle est ouverte dans un autre onglet, elle y sera fermée. Créer ou rejoindre une
            autre partie abandonne celle-ci : tu la perdras si tu n'y reviens pas à temps.
          </p>
        </section>
      )}

      <section>
        <button type="button" className="primary" onClick={session.create}>
          Créer une partie
        </button>
      </section>

      <form noValidate onSubmit={submit}>
        <label htmlFor="invite-code">Code d'invitation</label>
        <input
          ref={input}
          id="invite-code"
          type="text"
          value={codeText}
          onChange={(event) => onCodeTextChange(event.target.value)}
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="go"
          aria-invalid={Boolean(codeError)}
          aria-describedby={codeError ? 'invite-code-error invite-code-help' : 'invite-code-help'}
        />
        <p id="invite-code-help">{INVITE_CODE_LENGTH} caractères, donnés par ton adversaire.</p>
        {codeError && (
          <p id="invite-code-error" role="alert">
            {codeError}
          </p>
        )}
        <button type="submit">Rejoindre</button>
      </form>
    </>
  );
}
