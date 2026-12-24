import {
  checkNickname,
  INVITE_CODE_LENGTH,
  NICKNAME_MAX_LENGTH,
  NICKNAME_MIN_LENGTH,
  type NicknameError,
} from '@slayers-remains/shared';
import { type SubmitEvent, useRef, useState } from 'react';
import { type Theme, themeNumber } from '../theme/themes';
import { ThemePicker } from '../theme/ThemePicker';
import type { GameSession, SessionState } from './game-session';
import { checkInviteCode, type InviteCodeError } from './invite-code';
import { INVITE_CODE_ERRORS, NICKNAME_ERRORS, noticeText } from './messages';
import { saveNickname } from './nickname-storage';
import { TextField } from './TextField';

interface Props {
  state: Extract<SessionState, { status: 'HOME' }>;
  session: GameSession;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
  /** Les deux textes sont gardés par App : ils doivent rester après une connexion refusée. */
  nicknameText: string;
  onNicknameTextChange: (text: string) => void;
  codeText: string;
  onCodeTextChange: (text: string) => void;
}

interface InputErrors {
  nickname: NicknameError | null;
  code: InviteCodeError | null;
}

export function HomeScreen({
  state,
  session,
  theme,
  onThemeChange,
  nicknameText,
  onNicknameTextChange,
  codeText,
  onCodeTextChange,
}: Props) {
  const { notice, canResume } = state;
  const nicknameInput = useRef<HTMLInputElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  /** Résultat du dernier contrôle. Il remplace la réponse du serveur sur le code précédent. */
  const [inputErrors, setInputErrors] = useState<InputErrors | null>(null);

  const message = notice && noticeText(notice, canResume);
  const isAboutCode = notice === 'NOT_FOUND' || notice === 'FULL';

  function codeErrorText(): string | null {
    if (inputErrors) return inputErrors.code && INVITE_CODE_ERRORS[inputErrors.code];
    return isAboutCode ? message : null;
  }

  function showErrors(errors: InputErrors) {
    setInputErrors(errors);
    if (errors.nickname) nicknameInput.current?.focus();
    else if (errors.code) codeInput.current?.focus();
  }

  function create() {
    const nickname = checkNickname(nicknameText);
    showErrors({ nickname: 'error' in nickname ? nickname.error : null, code: null });
    if ('error' in nickname) return;
    saveNickname(nickname.nickname);
    session.create(nickname.nickname, themeNumber(theme));
  }

  function join(event: SubmitEvent) {
    event.preventDefault();
    const nickname = checkNickname(nicknameText);
    const code = checkInviteCode(codeText);
    showErrors({
      nickname: 'error' in nickname ? nickname.error : null,
      code: 'error' in code ? code.error : null,
    });
    if ('error' in nickname || 'error' in code) return;
    saveNickname(nickname.nickname);
    session.join(code.code, nickname.nickname, themeNumber(theme));
  }

  return (
    <>
      {message && !isAboutCode && <p role="alert">{message}</p>}

      {canResume && (
        <section className="panel">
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

      <ThemePicker theme={theme} onThemeChange={onThemeChange} />

      <div className="panel entry">
        {/* Hors du formulaire : la touche Entrée n'y fait rien, car deux actions sont possibles. */}
        <section>
          <TextField
            ref={nicknameInput}
            id="nickname"
            label="Pseudo"
            help={`De ${NICKNAME_MIN_LENGTH} à ${NICKNAME_MAX_LENGTH} caractères : lettres, chiffres et _. Ton adversaire le verra.`}
            error={inputErrors?.nickname ? NICKNAME_ERRORS[inputErrors.nickname] : null}
            value={nicknameText}
            onTextChange={onNicknameTextChange}
            autoCapitalize="none"
            autoComplete="nickname"
            autoCorrect="off"
            enterKeyHint="done"
            aria-required
          />
          <button type="button" className="primary" onClick={create}>
            Créer une partie
          </button>
        </section>

        <form noValidate onSubmit={join}>
          <TextField
            ref={codeInput}
            id="invite-code"
            label="Code d'invitation"
            help={`${INVITE_CODE_LENGTH} caractères, donnés par ton adversaire.`}
            error={codeErrorText()}
            value={codeText}
            onTextChange={onCodeTextChange}
            autoCapitalize="characters"
            autoComplete="off"
            enterKeyHint="go"
          />
          <button type="submit">Rejoindre</button>
        </form>
      </div>
    </>
  );
}
